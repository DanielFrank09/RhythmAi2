import React, { useEffect, useState } from 'react';
import { SignalingClient } from '../../multiplayer/Signaling';

interface Props {
  onClose?: () => void;
}

export const MultiplayerLobby: React.FC<Props> = ({ onClose }) => {
  const [client] = useState(() => new SignalingClient());
  const [room, setRoom] = useState<string | null>(null);
  const [players, setPlayers] = useState<string[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    client.connect();
    client.onMessage((type, payload, from) => {
      if (type === 'peer-connected') {
        setPlayers((p) => [...p, payload.id]);
      }
      if (type === 'data') {
        if (payload?.cmd === 'start') {
          setLogs((l) => [...l, `Start received from ${from}`]);
        }
      }
    });
    return () => {};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreate = () => {
    client.createRoom();
    client.ws!.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.type === 'created') {
        setRoom(m.room);
        setConnected(true);
        setLogs((l) => [...l, `Created room ${m.room}`]);
      }
      if (m.type === 'peer-joined') setPlayers((p) => [...p, m.id]);
    };
  };

  const handleJoin = (code: string) => {
    client.joinRoom(code);
    client.ws!.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.type === 'joined') {
        setRoom(m.room);
        setConnected(true);
        setLogs((l) => [...l, `Joined room ${m.room}`]);
      }
      if (m.type === 'peer-joined') setPlayers((p) => [...p, m.id]);
    };
  };

  const handleStart = () => {
    client.broadcastData({ cmd: 'start', ts: Date.now() });
    setLogs((l) => [...l, 'Started game (broadcast)']);
  };

  return (
    <div className="builder-overlay">
      <div className="builder-upload-panel" style={{ width: 640 }}>
        <button className="builder-close-btn" onClick={onClose}>✕</button>
        <h2 className="builder-title">Multiplayer Lobby</h2>

        {!room && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="builder-toolbar-btn" onClick={handleCreate}>Create Room</button>
            <input placeholder="Room code" id="joinCode" />
            <button className="builder-toolbar-btn" onClick={() => {
              const v = (document.getElementById('joinCode') as HTMLInputElement).value.trim();
              if (v) handleJoin(v.toUpperCase());
            }}>Join Room</button>
          </div>
        )}

        {room && (
          <>
            <p>Room code: <strong>{room}</strong></p>
            <p>Players: {players.length + 1} (you + {players.length})</p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="builder-toolbar-btn" onClick={handleStart} disabled={!connected}>Start</button>
            </div>
            <div style={{ marginTop: 12 }}>
              <strong>Log</strong>
              <div style={{ maxHeight: 160, overflow: 'auto', background: '#0f1724', padding: 8 }}>
                {logs.map((l, i) => <div key={i}>{l}</div>)}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default MultiplayerLobby;
 
