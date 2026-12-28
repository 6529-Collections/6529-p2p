//! Two opt-in test peers. Only a pinned local peer can use the bounded mailbox.
//! Both ends use the AI transport and negotiate a separate protocol for Waves.
use ai_net::{
    Keypair, PeerId, pq_noise as pq,
    wire::{read_frame, write_frame},
};
use futures::StreamExt;
use libp2p::{StreamProtocol, Transport, swarm::SwarmEvent, tcp};
use serde_json::{Value, json};
use std::{
    fs,
    io::{self, BufRead, Write},
    path::Path,
    sync::{Arc, atomic::AtomicBool},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
const MAX: usize = 131072;
const PROTO: StreamProtocol = StreamProtocol::new("/6529/lab/wave-mail/1");
fn reply(v: Value) {
    println!("{v}");
    io::stdout().flush().unwrap()
}
fn mailbox(q: &Value) -> Value {
    let token = q["box"].as_str().unwrap_or("");
    if token.len() != 64 || !token.bytes().all(|c| c.is_ascii_hexdigit()) {
        return json!("scope");
    }
    let dir = Path::new("mail");
    let path = dir.join(token);
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs();
    for f in fs::read_dir(dir).unwrap() {
        let f = f.unwrap();
        if f.file_type().unwrap().is_file()
            && f.metadata().unwrap().modified().unwrap().elapsed().unwrap_or_default().as_secs() >= 1200
        {
            fs::remove_file(f.path()).unwrap();
        }
    }
    let old = fs::read(&path).ok().map(|b| serde_json::from_slice::<Value>(&b).unwrap());
    if let Some(x) = &old {
        if x["at"].as_u64().unwrap() > now {
            return json!("clock");
        }
    }
    match q["op"].as_str().unwrap_or("") {
        "get" => old.map_or(Value::Null, |x| x["packet"].clone()),
        "ack" if old.as_ref().is_some_and(|x| x["packet"] == q["packet"]) => {
            fs::remove_file(&path).unwrap();
            json!("removed")
        }
        "put" => {
            let p = &q["packet"];
            if !p.is_array() || p.to_string().len() > 65536 {
                return json!("invalid");
            }
            if let Some(x) = old {
                return if x["packet"] == *p { json!("duplicate") } else { json!("conflict") };
            }
            if fs::read_dir(dir).unwrap().count() >= 32 {
                return json!("full");
            }
            let tmp = dir.join("pending");
            let mut out = fs::File::create_new(&tmp).unwrap();
            write!(out, "{}", json!({"at":now,"packet":p})).unwrap();
            out.sync_all().unwrap();
            drop(out);
            fs::rename(tmp, path).unwrap();
            json!("stored")
        }
        _ => json!("denied"),
    }
}
#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() {
    let role = std::env::args().nth(1).unwrap();
    let split = role.starts_with("split-");
    let server = role == "store" || role == "split-store";
    if split {
        fs::create_dir_all("mail").unwrap();
        // The tmp file has never been acknowledged. A retry must be possible.
        if Path::new("mail/pending").exists() {
            fs::remove_file("mail/pending").unwrap();
        }
    }
    let kp = Keypair::generate_ed25519();
    let security = Arc::new(pq::SecurityTable::default());
    let cfg = pq::Config::new(&kp, Arc::new(AtomicBool::new(true)), security.clone()).unwrap();
    let tcp = tcp::tokio::Transport::new(tcp::Config::default().nodelay(true))
        .and_then(move |io, ep| pq::upgrade(io, ep, cfg.clone()));
    let mut swarm = libp2p::SwarmBuilder::with_existing_identity(kp)
        .with_tokio()
        .with_other_transport(|_| tcp)
        .unwrap()
        .with_behaviour(|_| libp2p_stream::Behaviour::new())
        .unwrap()
        .with_swarm_config(|c| c.with_idle_connection_timeout(Duration::from_secs(120)))
        .build();
    let mut control = swarm.behaviour().new_control();
    let mut incoming = control.accept(PROTO).unwrap();
    let mut port = 0;
    if server {
        fs::create_dir_all("mail").unwrap();
        swarm.listen_on("/ip4/127.0.0.1/tcp/0".parse().unwrap()).unwrap();
        loop {
            if let SwarmEvent::NewListenAddr { address, .. } = swarm.select_next_some().await {
                port = address.to_string().rsplit('/').next().unwrap().parse::<u16>().unwrap();
                break;
            }
        }
    }
    reply(json!([swarm.local_peer_id().to_string(), port]));
    let mut lines = io::stdin().lock().lines();
    let config: Value = serde_json::from_str(&lines.next().unwrap().unwrap()).unwrap();
    let expected: PeerId = config[0].as_str().unwrap().parse().unwrap();
    if !server {
        let remote = u16::try_from(config[1].as_u64().unwrap()).unwrap();
        let addr: libp2p::Multiaddr = format!("/ip4/127.0.0.1/tcp/{remote}/p2p/{expected}").parse().unwrap();
        swarm.dial(addr).unwrap()
    }
    loop {
        if let SwarmEvent::ConnectionEstablished { peer_id, endpoint, .. } = swarm.select_next_some().await {
            assert_eq!(peer_id, expected);
            assert!(security.take(&peer_id, &endpoint).unwrap().post_quantum());
            break;
        }
    }
    tokio::spawn(async move {
        loop {
            match swarm.select_next_some().await {
                SwarmEvent::ConnectionEstablished { .. } => std::process::exit(7),
                SwarmEvent::ConnectionClosed { .. } => break,
                _ => (),
            }
        }
    });
    if split {
        // Only deposits travel on the peer link. Reads and removals are local.
        let lock = Arc::new(std::sync::Mutex::new(()));
        let other = lock.clone();
        tokio::spawn(async move {
            let (id, mut channel) = incoming.next().await.unwrap();
            assert_eq!(id, expected);
            while let Ok(q) = read_frame::<_, Value>(&mut channel, MAX).await {
                let r = if q["op"] == "put" {
                    let _guard = other.lock().unwrap();
                    mailbox(&q)
                } else {
                    json!("denied")
                };
                write_frame(&mut channel, &r, MAX).await.unwrap();
            }
        });
        let mut channel = control.open_stream(expected, PROTO).await.unwrap();
        reply(json!("hybrid"));
        for line in lines {
            let q: Value = serde_json::from_str(&line.unwrap()).unwrap();
            if q["op"] == "put" {
                write_frame(&mut channel, &q, MAX).await.unwrap();
                reply(read_frame::<_, Value>(&mut channel, MAX).await.unwrap());
            } else {
                let _guard = lock.lock().unwrap();
                reply(mailbox(&q));
            }
        }
    } else if server {
        let (id, mut channel) = incoming.next().await.unwrap();
        assert_eq!(id, expected);
        reply(json!("hybrid"));
        while let Ok(q) = read_frame::<_, Value>(&mut channel, MAX).await {
            let r = mailbox(&q);
            write_frame(&mut channel, &r, MAX).await.unwrap();
        }
    } else {
        let mut channel = control.open_stream(expected, PROTO).await.unwrap();
        reply(json!("hybrid"));
        for line in lines {
            let q: Value = serde_json::from_str(&line.unwrap()).unwrap();
            write_frame(&mut channel, &q, MAX).await.unwrap();
            reply(read_frame::<_, Value>(&mut channel, MAX).await.unwrap());
        }
    }
}
