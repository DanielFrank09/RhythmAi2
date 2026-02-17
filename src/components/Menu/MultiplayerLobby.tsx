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
  const [isHost, setIsHost] = useState(false);
  const [chosenSong, setChosenSong] = useState<string | null>(null);
  const [myReady, setMyReady] = useState(false);
  const [readyMap, setReadyMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    client.connect();
    client.onMessage((type, payload, from) => {
      if (type === 'connected') {
        setConnected(true);
        setLogs((l) => [...l, 'Signaling connected']);
        return;
      }
      if (type === 'error') {
        setConnected(false);
        console.error('Signaling error received:', payload);
        setLogs((l) => [...l, `Signaling error: ${typeof payload === 'object' ? JSON.stringify(payload, null, 2) : String(payload)}`]);
        return;
      }
      if (type === 'closed') {
        setConnected(false);
        console.warn('Signaling closed:', payload);
        setLogs((l) => [...l, `Signaling closed: ${typeof payload === 'object' ? JSON.stringify(payload, null, 2) : String(payload)}`]);
        return;
      }
      if (type === 'created' || type === 'joined') {
        setRoom(payload?.room ?? client.room ?? null);
        setIsHost(type === 'created');
        // initialize our own ready state
        setReadyMap((r) => ({ ...r, [client.id ?? 'me']: false }));
        setLogs((l) => [...l, `${type === 'created' ? 'Created' : 'Joined'} room ${payload?.room ?? client.room}`]);
        return;
      }

      if (type === 'peer-joined') {
        setPlayers((p) => [...p, payload.id]);
        console.log('Peer joined:', payload.id);
        setLogs((l) => [...l, `Peer joined: ${payload.id}`]);
        setReadyMap((r) => ({ ...r, [payload.id]: false }));
        return;
      }

      if (type === 'peer-left') {
        setPlayers((p) => p.filter((id) => id !== payload.id));
        console.log('Peer left:', payload.id);
        setLogs((l) => [...l, `Peer left: ${payload.id}`]);
        setReadyMap((r) => {
          const copy = { ...r };
          delete copy[payload.id];
          return copy;
        });
        return;
      }

      if (type === 'peer-connected') {
        setPlayers((p) => [...p, payload.id]);
        return;
      }

      if (type === 'data') {
        console.debug('Signaling data message:', { from, payload });
        if (payload?.cmd === 'start') {
          setLogs((l) => [...l, `Start received from ${from} — song: ${payload.song ?? 'unknown'}`]);
        }
        if (payload?.cmd === 'song-select') {
          setChosenSong(payload.song ?? null);
          setLogs((l) => [...l, `Song selected: ${payload.song} by ${from ?? 'host'}`]);
        }
        if (payload?.cmd === 'ready') {
          setReadyMap((r) => ({ ...r, [from ?? 'unknown']: !!payload.ready }));
          setLogs((l) => [...l, `${from} is ${payload.ready ? 'ready' : 'not ready'}`]);
        }
      }
    });

    return () => {
      // no-op for now; SignalingClient has no explicit disconnect
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreate = () => {
    client.createRoom();
    setLogs((l) => [...l, 'Create room requested…']);
  };

  const handleJoin = (code: string) => {
    client.joinRoom(code);
    setLogs((l) => [...l, `Join requested for ${code}`]);
  };

  const handleSetSong = () => {
    if (!chosenSong) return;
    client.broadcastData({ cmd: 'song-select', song: chosenSong });
    setLogs((l) => [...l, `Broadcasted song selection: ${chosenSong}`]);
  };

  const toggleReady = () => {
    const next = !myReady;
    setMyReady(next);
    client.broadcastData({ cmd: 'ready', ready: next });
    setReadyMap((r) => ({ ...r, [client.id ?? 'me']: next }));
  };

  const allReady = () => {
    // consider all peers in readyMap
    const vals = Object.values(readyMap);
    if (vals.length === 0) return myReady;
    return myReady && vals.every(Boolean);
  };

  const handleStart = () => {
    if (!isHost) return;
    client.broadcastData({ cmd: 'start', ts: Date.now(), song: chosenSong });
    setLogs((l) => [...l, 'Host started the game']);
  };

  return (
    <div className="builder-overlay">
      <div className="builder-upload-panel" style={{ width: 640 }}>
        <button className="builder-close-btn" onClick={onClose}>✕</button>
        <h2 className="builder-title">Multiplayer Lobby</h2>

        {!room && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="builder-toolbar-btn" onClick={handleCreate} disabled={!connected}>Create Room</button>
            <input placeholder="Room code" id="joinCode" />
            <button className="builder-toolbar-btn" onClick={() => {
              const v = (document.getElementById('joinCode') as HTMLInputElement).value.trim();
              if (v) handleJoin(v.toUpperCase());
            }} disabled={!connected}>Join Room</button>
            <div style={{ alignSelf: 'center', marginLeft: 8 }}>
              <span style={{ color: connected ? '#4ade80' : '#f87171' }}>{connected ? 'Connected' : 'Disconnected'}</span>
            </div>
          </div>
        )}

        {room && (
          <>
            <p>Room code: <strong>{room}</strong></p>
            <div style={{ marginBottom: 8 }}>
              <strong>Players</strong>
              <ul style={{ marginTop: 6 }}>
                <li><strong>You</strong> {client.id ? `(${client.id})` : ''} — {myReady ? 'Ready' : 'Not ready'}</li>
                {players.map((p) => (
                  <li key={p}>{p} — {readyMap[p] ? 'Ready' : 'Not ready'}</li>
                ))}
              </ul>
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
              {isHost ? (
                <>
                  <input
                    placeholder="Song name or URL"
                    value={chosenSong ?? ''}
                    onChange={(e) => setChosenSong(e.target.value)}
                    className="builder-input"
                    style={{ flex: 1 }}
                  />
                  <button className="builder-toolbar-btn" onClick={handleSetSong} disabled={!chosenSong}>Set Song</button>
                </>
              ) : (
                <div style={{ flex: 1 }}>
                  <em>Waiting for host to select a song</em>
                </div>
              )}
            </div>

            {chosenSong && (
              <p>Selected song: <strong>{chosenSong}</strong></p>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <button className="builder-toolbar-btn" onClick={toggleReady}>{myReady ? 'Unready' : 'Ready'}</button>
              <button className="builder-toolbar-btn" onClick={handleStart} disabled={!isHost || !allReady()}>
                {isHost ? 'Start (when all ready)' : 'Waiting for host'}
              </button>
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
 
