import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, standalone } from '../api';
import { Card, DataTable, ErrorBox, useAsync } from '../components/ui';
import { useApp } from '../context';
import { fmtDate } from '../format';
import { ExportLink } from '../components/ExportLink';
import { ModeSwitch } from '../components/ModeSwitch';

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
        <Card title="Display" icon="gear">
          <div className="col tight" style={{ marginBottom: 14 }}>
            <span className="muted">Amount of detail</span>
            <ModeSwitch />
            <span className="note">Easy hides less important panels and details to reduce clutter; Full shows everything. The words, tools, rules and your holdings are the same in both.</span>
          </div>
          <label className="check"><input type="checkbox" checked={!!profile?.settings.lightTheme} onChange={(e) => updateSettings({ lightTheme: e.target.checked })} /> Light theme</label>
          <br />
          <label className="check"><input type="checkbox" checked={profile?.settings.hints ?? true} onChange={(e) => updateSettings({ hints: e.target.checked })} /> Educational hints on financial terms</label>
          <p className="small muted" style={{ marginTop: 8 }}>Hints explain concepts, why they matter and their limitations. They never suggest trades.</p>
        </Card>
        {game && (
          <Card title="Export this game" icon="download">
            <div className="col">
              <ExportLink className="btn" url={`/api/games/${game.id}/export?format=json`}>Complete session log (JSON, versioned)</ExportLink>
              <div className="row">
                <ExportLink className="btn" url={`/api/games/${game.id}/export?format=csv&table=transactions`}>Transactions CSV</ExportLink>
                <ExportLink className="btn" url={`/api/games/${game.id}/export?format=csv&table=portfolio`}>Portfolio history CSV</ExportLink>
                <ExportLink className="btn" url={`/api/games/${game.id}/export?format=csv&table=ledger`}>Ledger CSV</ExportLink>
                <ExportLink className="btn" url={`/api/games/${game.id}/export?format=csv&table=statistics`}>Statistics CSV</ExportLink>
              </div>
              <p className="small muted">The session log contains the configuration, dataset and engine versions and every command, so anyone with the same dataset can replay and verify it.</p>
              {game.mystery && <p className="small warn">Mystery mode: exported files use real dates and names (they are needed to verify the session), so opening them reveals the period.</p>}
            </div>
          </Card>
        )}
      </div>
      <Card title="About and licences" icon="book">
        <p className="small">TradingSim is an educational simulator. Nothing in it is investment advice, and results in a simulation say little about real-world skill.</p>
        <p className="small">Charts: TradingView Lightweight Charts™, Copyright © TradingView, Inc. — <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">tradingview.com</a> (Apache-2.0). Other open-source components and their licence texts: <a href="./third-party-licenses.txt" target="_blank" rel="noreferrer">third-party-licenses.txt</a>.</p>
        <p className="small muted">Market data are built on this computer from the provider you chose and are subject to that provider's terms; see <code>DATA_SOURCES.md</code>.</p>
      </Card>
      {standalone && (
        <Card title="Where your games are saved" icon="save">
          <p className="small">This is the browser version: the simulation runs in this page and saves profiles and games in this browser's storage, on this device only. Clearing this site's data (or using a private window) removes them, and they do not follow you to another browser or device.</p>
          <p className="small muted">To keep a game safe or continue it elsewhere, export its session log (above) and import it on the Compare players page, here or in the desktop version. Build {__BUILD_ID__}.</p>
        </Card>
      )}
      {game && (
        <Card title="Save slots" icon="save" actions={<><input placeholder="Slot name" value={name} onChange={(e) => setName(e.target.value)} /><button className="primary small" onClick={save}>Save now</button></>}>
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
