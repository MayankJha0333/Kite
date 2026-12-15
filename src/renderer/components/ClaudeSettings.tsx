import { useEffect, useState } from 'react';
import { Check, Copy, Sparkles } from 'lucide-react';
import type { ClaudeAction, ClaudeStatus } from '@shared/claude';
import { agoText } from '@shared/extensions';
import { claudeSpace, ensureClaudeSpace } from '@shared/spaces';
import { act, toast, useKite } from '../store';
import { bridge, now } from '../platform';
import { switchSpaceCmd } from '../commands';
import { Badge, Group, Row, closePanel } from './Sheet';

/** The state of Claude's connection, kept in step with the main process. */
function useClaudeStatus(): [ClaudeStatus | null, (s: ClaudeStatus) => void] {
  const [status, set] = useState<ClaudeStatus | null>(null);
  useEffect(() => {
    let live = true;
    void bridge.claudeStatus().then((s) => live && set(s));
    const off = bridge.onClaudeStatus(set);
    return () => {
      live = false;
      off();
    };
  }, []);
  return [status, set];
}

function copy(text: string, done: string) {
  navigator.clipboard
    .writeText(text)
    .then(() => toast(done))
    .catch(() => toast('Couldn’t copy that'));
}

export function ClaudeSection() {
  const [status, setStatus] = useClaudeStatus();
  const [busy, setBusy] = useState(false);
  const space = useKite((x) => claudeSpace(x.s));
  // "Last used" counts up while Settings stays open.
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  const run = async (action: ClaudeAction) => {
    setBusy(true);
    try {
      if (action === 'setup') act((d) => ensureClaudeSpace(d));
      const next = await bridge.claudeAct(action);
      setStatus(next);
      if (next.state === 'off') toast('Claude is off. Its Space is still here.');
      else if (next.cli === 'added') toast(action === 'rotate' ? 'New key made, and Claude Code has it' : 'Claude is ready. Ask Claude Code to open a page.');
      else toast(next.cli === 'found' ? 'Claude’s Space is ready, but Claude Code didn’t take it. Copy the command.' : 'Claude’s Space is ready. Copy the command to finish in Claude Code.');
    } catch {
      toast('Couldn’t change Claude’s setup');
    } finally {
      setBusy(false);
    }
  };

  if (!status) return null;
  if (status.state === 'off')
    return (
      <Group title="Claude" icon={<Sparkles size={14} />} badge={<Badge on={false}>Not set up</Badge>} desc="Give Claude its own Space. Claude Code can open, read and use the tabs there, and nothing else in Kite." testId="claude-group">
        <Row title="Make a Space for Claude" desc="Also adds Kite to Claude Code, so it can use the tabs there.">
          <button className="btn primary" data-testid="claude-setup" disabled={busy} onClick={() => void run('setup')}>
            Set up Claude
          </button>
        </Row>
      </Group>
    );

  const added = status.cli === 'added';
  return (
    <Group title="Claude" icon={<Sparkles size={14} />} badge={<Badge on={added}>{added ? 'Connected' : 'Needs a step'}</Badge>} desc="Claude Code can open, read and use the tabs in Claude’s Space, and nothing else in Kite." testId="claude-group">
      <Row
        title="Claude Code"
        desc={added ? 'Kite is in Claude Code’s tools.' : status.cli === 'found' ? 'Claude Code didn’t take it. Run this once in a terminal.' : 'Claude Code wasn’t found here. Run this once in a terminal.'}
        value={added ? <span data-testid="claude-added"><Check size={12} aria-hidden="true" /> Added</span> : undefined}
      >
        <button className="btn" data-testid="claude-copy" onClick={() => copy(status.addCommand, 'Command copied')}>
          <Copy size={14} /> Copy command
        </button>
      </Row>
      <Row title="Claude Space" desc={space ? `${space.icon} ${space.name}. Its tabs stay awake and keep their own sign-ins.` : 'The Space was deleted. Set up again to make a new one.'}>
        {space ? (
          <button
            className="btn"
            data-testid="claude-open"
            onClick={() => {
              switchSpaceCmd(space.id);
              closePanel();
            }}
          >
            Open
          </button>
        ) : (
          <button className="btn" data-testid="claude-remake" disabled={busy} onClick={() => void run('setup')}>
            Make it again
          </button>
        )}
      </Row>
      <Row title="Last used" desc="When Claude last ran something in Kite." value={<span data-testid="claude-last">{status.lastCallAt ? agoText(status.lastCallAt, now()) : 'not yet'}</span>}>
        <span />
      </Row>
      <Row title="New key" desc="Cuts off the key Claude Code has now, then gives it a new one.">
        <button className="btn" data-testid="claude-rotate" disabled={busy} onClick={() => void run('rotate')}>
          New key
        </button>
      </Row>
      <Row title="Turn off" desc="Stops Claude from reaching Kite and takes Kite out of Claude Code. The Space stays.">
        <button className="btn danger" data-testid="claude-off" disabled={busy} onClick={() => void run('off')}>
          Turn off
        </button>
      </Row>
    </Group>
  );
}
