import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { Card, DataTable, ErrorBox, useAsync } from '../components/ui';
import { useApp } from '../context';
import { fmtDate } from '../format';

export default function Settings() {
  const { profile, updateSettings, game, setGameId } = useApp();
  const nav = useNavigate();
  const saves = useAsync<any[]>(() => (game ? api.get(`/api/games/${game.id}/saves`) : Promise.resolve([])), [game?.id, game?.decisionDate]);
  const [name, setName] = useState('');
  const [err, setErr] = useState<string>();
  const save = async () => {
    try {
      await api.post(`/api/games/${game!.id}/saves`, { name: name || `Week ${game!.weekIndex}` });
      setName('');
      saves.reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const branch = async (sid: number) => {
    const g = await api.post(`/api/games/${game!.id}/saves/${sid}/branch`);
    setGameId(g.id);
    nav('/dashboard');
  };
  return (
    <div className="col">
      <h1>Settings and saves</h1>
      <div className="grid g2">
        <Card title="Display">
          <label className="check"><input type="checkbox" checked={profile?.settings.theme === 'light'} onChange={(e) => updateSettings({ theme: e.target.checked ? 'light' : 'dark' })} /> Light mode</label>
          <br />
          <label className="check"><input type="checkbox" checked={profile?.settings.hints ?? true} onChange={(e) => updateSettings({ hints: e.target.checked })} /> Educational hints on financial terms</label>
          <p className="small muted" style={{ marginTop: 8 }}>Hints explain concepts, why they matter and their limitations. They never suggest trades.</p>
        </Card>
        {game && (
          <Card title="Export this game">
            <div className="col">
              <a className="btn" href={`/api/games/${game.id}/export?format=json`}>Complete session log (JSON, versioned)</a>
              <div className="row">
                <a className="btn" href={`/api/games/${game.id}/export?format=csv&table=transactions`}>Transactions CSV</a>
                <a className="btn" href={`/api/games/${game.id}/export?format=csv&table=portfolio`}>Portfolio history CSV</a>
                <a className="btn" href={`/api/games/${game.id}/export?format=csv&table=ledger`}>Ledger CSV</a>
                <a className="btn" href={`/api/games/${game.id}/export?format=csv&table=statistics`}>Statistics CSV</a>
              </div>
              <p className="small muted">The session log contains the configuration, dataset and engine versions and every command, so anyone with the same dataset can replay and verify it.</p>
              {game.mystery && <p className="small warn">Mystery mode: exported files use real dates and names (they are needed to verify the session), so opening them reveals the period.</p>}
            </div>
          </Card>
        )}
      </div>
      <Card title="About and licences">
        <p className="small">TradingSim is an educational simulator. Nothing in it is investment advice, and results in a simulation say little about real-world skill.</p>
        <p className="small">Charts: TradingView Lightweight Charts™, Copyright © TradingView, Inc. — <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">tradingview.com</a> (Apache-2.0). Other open-source components are listed in <code>THIRD_PARTY_NOTICES.md</code>.</p>
        <p className="small muted">Market data are built on this computer from the provider you chose and are subject to that provider's terms; see <code>DATA_SOURCES.md</code>.</p>
      </Card>
      {game && (
        <Card title="Save slots" actions={<><input placeholder="Slot name" value={name} onChange={(e) => setName(e.target.value)} /><button className="primary small" onClick={save}>Save now</button></>}>
          {err && <ErrorBox error={err} />}
          <p className="small muted">The game is saved automatically after every action. Loading a slot starts a new game that continues from that point; the original game is not changed.</p>
          <DataTable rows={saves.data ?? []} columns={[
            { key: 'k', label: 'Type', render: (s: any) => (s.kind === 'auto' ? 'Autosave' : s.slot_name) },
            { key: 'w', label: 'Week', render: (s: any) => s.week_index, num: true },
            { key: 'd', label: 'Simulated date', render: (s: any) => fmtDate(s.sim_date) },
            { key: 'c', label: 'Saved', render: (s: any) => new Date(s.created_at).toLocaleString() },
            { key: 'h', label: 'State hash', render: (s: any) => <span className="mono small">{s.state_hash.slice(0, 12)}</span> },
            { key: 'b', label: '', render: (s: any) => (s.kind === 'slot' ? <button className="small" onClick={() => branch(s.id)}>Continue from here</button> : null) },
          ]} />
        </Card>
      )}
    </div>
  );
}
