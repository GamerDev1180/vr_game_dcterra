import {
  Color3,
  Color4,
  type PBRMaterial,
  Engine,
  Matrix,
  ImageProcessingConfiguration,
  type Mesh,
  Scene,
  UniversalCamera,
  Vector3,
} from '@babylonjs/core';
import {
  DIFFICULTIES,
  type Difficulty,
  type MatchEnd,
  type MatchSettings,
  type MatchSnapshot,
  createWorkbenchConfig,
  createWorkstation,
  generateCase,
} from '@itvr/shared';
import { AudioSystem } from './audio/audio-system';
import { type GraphicsSettings, loadSettings, saveSettings } from './engine/settings';
import { Tweens } from './engine/tweens';
import { Round, type World } from './gameplay/round';
import { buildKeyboard } from './hardware/models/bench-tools';
import { AssetRegistry } from './hardware/asset-registry';
import { mm } from './hardware/layout';
import { CASE, buildCase, buildPsu } from './hardware/models/case-psu';
import { buildMotherboard } from './hardware/models/motherboard';
import { DesktopInput } from './interaction/desktop-input';
import { InteractionController } from './interaction/interaction-controller';
import { type Authority, LocalAuthority, NetworkAuthority } from './multiplayer/authority';
import { MatchClient } from './multiplayer/match-client';
import { BENCH, buildLab } from './scene/lab';
import { MaterialLibrary } from './scene/materials';
import { Hud } from './ui/hud';
import { MenuUI, formatClock, statusText } from './ui/menu';
import { MonitorUI } from './ui/monitor-ui';
import { XrControls } from './xr/xr-controls';
import './style.css';

const DYNAMIC_MATERIALS = new Set([
  'emissive-rgb',
  'emissive-power-led',
  'emissive-led-CPU-off',
  'emissive-led-DRAM-off',
  'emissive-led-VGA-off',
  'emissive-led-BOOT-off',
  'emissive-opp-power-led',
]);

function setLoading(text: string): void {
  const el = document.getElementById('loading-text');
  if (el) el.textContent = text;
}

interface ModeRequest {
  mode: 'sandbox' | 'practice';
  difficulty: Difficulty;
  seed: string;
}

const params = new URLSearchParams(location.search);

/** Practice / sandbox requested directly in the URL (skips the main menu). */
function readMode(): ModeRequest | null {
  if (!params.has('difficulty') && !params.has('mode') && !params.has('seed')) return null;
  const d = params.get('difficulty') as Difficulty | null;
  return {
    mode: params.get('mode') === 'sandbox' ? 'sandbox' : 'practice',
    difficulty: d && DIFFICULTIES.includes(d) ? d : 'beginner',
    seed: params.get('seed') ?? Math.random().toString(36).slice(2, 10),
  };
}

/** Game server for matches: ?server=… or the page host on port 3001. */
function serverUrl(): string {
  return params.get('server') ?? `${location.protocol}//${location.hostname}:3001`;
}

async function connectAuthority(hud: Hud, req: ModeRequest): Promise<Authority> {
  const server = params.get('server');
  if (server) {
    try {
      setLoading(`Connecting to ${server}…`);
      return await NetworkAuthority.connect(server, {
        mode: req.mode,
        difficulty: req.difficulty,
        ...(params.has('seed') ? { seed: req.seed } : {}),
      });
    } catch (err) {
      console.warn('[net] falling back to local authority', err);
      hud.toast(`Server ${server} unreachable — running locally`, 'error');
    }
  }
  if (req.mode === 'sandbox')
    return new LocalAuthority(createWorkstation(createWorkbenchConfig()), {
      mode: 'sandbox',
      difficulty: null,
      caseId: null,
      workOrder: null,
    });
  const c = generateCase({ seed: req.seed, difficulty: req.difficulty });
  return new LocalAuthority(
    c.initial,
    { mode: 'practice', difficulty: req.difficulty, caseId: c.id, workOrder: c.workOrder },
    c,
  );
}

/** Opponent station: identical bench and PC hardware. Shows the rival's live status, never their parts. */
function buildOpponentPc(scene: Scene, mats: MaterialLibrary, parent: Mesh['parent']): Mesh {
  const c = buildCase(scene, mats);
  c.mesh.parent = parent;
  c.mesh.position.set(-0.66, BENCH.topY + 0.01, 0.45);
  c.powerLed.material = mats.emissive('opp-power-led', '#000000');
  const board = buildMotherboard(scene, mats);
  board.mesh.parent = c.mesh;
  board.mesh.position.set(mm(CASE.boardCentre.x), mm(CASE.boardCentre.y), mm(CASE.boardZ));
  const psu = buildPsu(scene, mats);
  psu.mesh.parent = c.mesh;
  psu.mesh.position.set(mm(CASE.psu.x), mm(CASE.psu.y), mm(CASE.psu.z));
  const kb = buildKeyboard(scene, mats, 'opponent-keyboard');
  kb.mesh.parent = parent;
  kb.mesh.position.set(0.6, BENCH.topY, 0.16);
  for (const m of [kb.mesh, ...Object.values(kb.keys), ...kb.mesh.getChildMeshes()]) m.isPickable = false;
  for (const m of [c.mesh, board.mesh, psu.mesh, c.sidePanel, ...c.rotors, ...psu.rotors]) {
    m.isPickable = false;
    m.freezeWorldMatrix();
  }
  return c.powerLed;
}

async function main(): Promise<void> {
  const canvas = document.getElementById('renderCanvas') as HTMLCanvasElement;
  const engine = new Engine(
    canvas,
    true,
    { stencil: true, powerPreference: 'high-performance', xrCompatible: true },
    true,
  );
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.04, 0.045, 0.05, 1);
  scene.skipPointerMovePicking = true; // we pick explicitly with predicates
  scene.imageProcessingConfiguration.toneMappingEnabled = true;
  scene.imageProcessingConfiguration.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
  scene.imageProcessingConfiguration.exposure = 1.05;
  scene.imageProcessingConfiguration.contrast = 1.15;

  let settings = loadSettings();
  const hud = new Hud(settings);

  // Reclaim a match seat right away (before the heavy scene build) so a reload never
  // outlasts the server's disconnect grace period.
  let resumable = false;
  try {
    resumable = sessionStorage.getItem('itvr.matchToken') != null;
  } catch {
    /* ignore */
  }
  const early =
    !readMode() && !params.get('join') && resumable
      ? MatchClient.connect(serverUrl(), '').catch(() => null)
      : Promise.resolve(null);

  setLoading('Building repair lab…');
  const mats = new MaterialLibrary(scene);
  const lab = buildLab(scene, mats);
  const camera = new UniversalCamera('desk-cam', new Vector3(-0.12, 1.58, -0.62), scene);
  camera.setTarget(new Vector3(-0.3, 1.05, 0.4));
  camera.attachControl(canvas, true);
  const assets = new AssetRegistry(scene);
  await assets.init();
  const oppLed = buildOpponentPc(scene, mats, lab.opponent.root);
  const tweens = new Tweens(scene);
  const audio = new AudioSystem(scene);
  const monitor = new MonitorUI(lab.player.monitorScreen, 'TECHLAB BENCH ASSISTANT');
  const oppMonitor = new MonitorUI(lab.opponent.monitorScreen, 'WORKSTATION 2 · FREE');
  const world: World = { engine, scene, canvas, lab, mats, camera, assets, audio, tweens, hud, monitor };

  const notify = (message: string, kind: 'info' | 'success' | 'error') => {
    hud.toast(message, kind);
    monitor.push(message, kind);
  };

  // ---------------------------------------------------------------- rounds
  let round: Round | null = null;
  let ic: InteractionController | null = null;
  let desktop: DesktopInput | null = null;
  let xrReady = false;
  let competitive = false;

  const setupInput = async (first: Round): Promise<void> => {
    const c = new InteractionController(scene, first.rig, lab, first.authority, tweens);
    ic = c;
    desktop = new DesktopInput(scene, camera, c);
    desktop.onHint = (t) => hud.setHint(t);
    c.onFeedback.add((f) => notify(f.message, f.kind));
    c.onPost.add((p) => round?.power.run(p));
    c.onKey.add((k) => void round?.firmware.key(k));
    c.onPsuTest.add((r) => {
      round?.showPsu(r);
      notify(
        r.verdict === 'within-spec' ? 'PSU tester: all rails within spec.' : 'PSU tester: no output.',
        r.verdict === 'within-spec' ? 'success' : 'error',
      );
    });
    c.onEvent.add((e) => {
      switch (e.type) {
        case 'grab':
          audio.grab(e.at);
          break;
        case 'snap':
          audio.snap(e.at, e.partKind);
          break;
        case 'drop':
          audio.drop(e.at);
          break;
        case 'reject':
          audio.reject(e.at);
          break;
        case 'click':
          audio.click(e.at);
          break;
      }
    });
    const xr = await XrControls.create(scene, c, lab.floor, (inXr) => {
      if (desktop) {
        desktop.enabled = !inXr;
        desktop.clearHover();
      }
      hud.setVisible(!inXr);
    }).catch((err) => {
      console.warn('[xr] unavailable', err);
      return null;
    });
    xrReady = xr != null;
  };

  const startRound = async (authority: Authority, title: string): Promise<Round> => {
    round?.dispose();
    round = null;
    const r = await Round.create(world, authority, notify);
    round = r;
    if (!ic) await setupInput(r);
    else ic.bind(r.rig, authority);
    ic!.showSlotHints = !competitive && settings.slotHints;
    monitor.setTitle(title);
    r.power.onRepaired = () => {
      const rep = authority.report();
      if (rep) setTimeout(() => hud.showReport(rep), 1500);
    };
    return r;
  };

  const endRound = () => {
    round?.dispose();
    round = null;
    monitor.setMode('off');
    monitor.setTitle('TECHLAB BENCH ASSISTANT');
    hud.setWorkOrder(null, '');
  };

  // ---------------------------------------------------------------- settings / loop
  const applySettings = (s: GraphicsSettings) => {
    settings = s;
    saveSettings(s);
    engine.setHardwareScalingLevel(1 / Math.max(0.5, s.renderScale) / Math.min(window.devicePixelRatio, 1.5));
    for (const m of scene.materials) m.unfreeze();
    lab.setShadowQuality(s.shadows);
    lab.setReflections(s.reflections);
    if (ic) ic.showSlotHints = !competitive && s.slotHints;
    audio.setVolume(s.volume);
    // Re-freeze once the new shader variants have compiled.
    scene.executeWhenReady(() => mats.freezeAll(DYNAMIC_MATERIALS));
  };
  hud.onSettings = applySettings;
  applySettings(settings);

  // ---------------------------------------------------------------- matches
  let client: MatchClient | null = null;
  let myTeam: number | null = null;
  let lastEnd: MatchEnd | null = null;
  const statusLine = (mode: string) =>
    hud.setStatus(
      `${mode} · ${xrReady ? 'VR ready — use the headset button' : 'desktop mode (no WebXR headset)'}`,
    );

  const setOpponent = (snap: MatchSnapshot | null) => {
    const led = oppLed.material as PBRMaterial;
    const opp = snap?.progress.find((p) => p.teamId !== myTeam);
    const on = !!opp?.powerOn;
    led.emissiveColor = on ? new Color3(0.85, 0.92, 1) : Color3.Black();
    led.emissiveIntensity = on ? 2.5 : 0;
    if (!snap || myTeam == null) {
      oppMonitor.setTitle('WORKSTATION 2 · FREE');
      oppMonitor.setMode('off');
      return;
    }
    const names =
      snap.players
        .filter((p) => p.teamId !== myTeam)
        .map((p) => p.name)
        .join(' & ') || 'Opponent';
    oppMonitor.setTitle(`WORKSTATION 2 · ${names.toUpperCase()}`);
    oppMonitor.setMode(
      'ticket',
      `\n\n   OPPONENT STATUS\n\n   ${statusText(opp)}\n\n   Power cycles: ${opp?.bootCount ?? 0}`,
    );
  };

  const menu = new MenuUI({
    practice: (d) => (location.search = `?difficulty=${d}`),
    sandbox: () => (location.search = '?mode=sandbox'),
    quick: (name, d) => void withClient(name, (c) => c.quick(d)),
    create: (name, s: Partial<MatchSettings>) => void withClient(name, (c) => c.create(s)),
    join: (name, code) => void withClient(name, (c) => c.join(code)),
    ready: (r) => client?.ready(r),
    settings: (s) => client?.settings(s),
    rematch: () => client?.rematch(),
    leave: () => {
      client?.leave();
      lastEnd = null;
      myTeam = null;
      competitive = false;
      endRound();
      setOpponent(null);
      menu.showMain();
      statusLine('Main menu');
    },
    openSettings: () => document.getElementById('settings')?.classList.toggle('hidden'),
    showReport: () => {
      const r = lastEnd?.report ?? round?.authority.report();
      if (r) hud.showReport(r, false);
    },
  });

  const wireClient = (c: MatchClient) => {
    c.onState.add((snap) => {
      menu.update(snap, c.playerId);
      setOpponent(snap);
    });
    c.onStart.add((s) => {
      myTeam = s.teamId;
      competitive = true;
      lastEnd = null;
      const authority = NetworkAuthority.forRound(c.socket, s.view, {
        mode: 'match',
        difficulty: c.snapshot?.settings.difficulty ?? null,
        caseId: s.caseId,
        workOrder: s.workOrder,
      });
      void startRound(authority, `MATCH · ROUND ${s.round}`).then(() => {
        hud.setWorkOrder(s.workOrder, `Match · round ${s.round} · case ${s.caseId}`);
        notify('Round started! Diagnose and repair your PC.', 'info');
        statusLine(`Match · ${c.snapshot?.settings.difficulty ?? ''} · server authority`);
      });
    });
    c.onEnd.add((e) => {
      lastEnd = e;
      menu.showResult(e, myTeam);
    });
    c.onConnection.add((up) =>
      notify(
        up ? 'Reconnected to the match server.' : 'Connection lost — reconnecting…',
        up ? 'success' : 'error',
      ),
    );
  };

  const withClient = async (
    name: string,
    fn: (c: MatchClient) => Promise<{ ok: boolean; error?: string } | { ok: true }>,
  ) => {
    try {
      if (!client) {
        menu.showMessage(`Connecting to ${serverUrl()}…`);
        const { client: c } = await MatchClient.connect(serverUrl(), name);
        client = c;
        wireClient(c);
      }
      const r = (await fn(client)) as { ok: boolean; error?: string };
      if (!r.ok) menu.showMain(r.error ?? 'Could not join.');
      else statusLine('Match lobby');
    } catch (err) {
      console.warn('[match]', err);
      client = null;
      menu.showMain(`Cannot reach the match server at ${serverUrl()}. Start it with "npm run dev:server".`);
    }
  };

  let lastTitleSec = -1;
  // Timer UI runs on an interval, not the render loop (browsers pause rendering in background tabs).
  setInterval(() => {
    if (!client) return;
    const now = client.serverNow();
    menu.tick(now, myTeam);
    const snap = client.snapshot;
    // Diegetic timer on the bench monitor strip (visible in VR).
    if (snap?.phase === 'running' && snap.roundEndsAtMs) {
      const sec = Math.ceil((snap.roundEndsAtMs - now) / 1000);
      if (sec !== lastTitleSec) {
        lastTitleSec = sec;
        const opp = snap.progress.find((p) => p.teamId !== myTeam);
        monitor.setTitle(
          `MATCH ${formatClock(snap.roundEndsAtMs - now)} · OPPONENT: ${statusText(opp).toUpperCase()}`,
        );
      }
    }
  }, 200);

  let fpsTimer = 0;
  engine.runRenderLoop(() => {
    scene.render();
    fpsTimer += engine.getDeltaTime();
    if (fpsTimer > 500) {
      fpsTimer = 0;
      hud.setFps(engine.getFps());
    }
  });
  window.addEventListener('resize', () => engine.resize());

  // ---------------------------------------------------------------- entry
  const req = readMode();
  if (req) {
    const authority = await connectAuthority(hud, req);
    setLoading('Assembling hardware…');
    const session = authority.session;
    const label =
      session.mode === 'sandbox'
        ? 'TECHLAB BENCH ASSISTANT · FREE BUILD SANDBOX'
        : `TECHLAB BENCH ASSISTANT · PRACTICE · ${(session.difficulty ?? '').toUpperCase()} · ${session.caseId}`;
    await startRound(authority, label);
    hud.setWorkOrder(
      session.workOrder,
      session.mode === 'practice'
        ? `Practice · ${session.difficulty} · case ${session.caseId} (add ?seed=${req.seed} to replay)`
        : '',
    );
    statusLine(
      `${session.mode === 'sandbox' ? 'Free build' : `Practice · ${session.difficulty}`} · ${authority.kind === 'server' ? 'server authority' : 'local authority'}`,
    );
  }
  await scene.whenReadyAsync();
  document.getElementById('loading')?.classList.add('done');
  if (req) {
    notify(
      req.mode === 'sandbox'
        ? 'Remove the side panel to start building.'
        : 'New ticket on the monitor. Power the PC on and observe the symptoms.',
      'info',
    );
  } else {
    const code = params.get('join');
    menu.showMain();
    statusLine('Main menu');
    // Invite links (?join=CODE) and resuming a match after a reload.
    if (code) void withClient('', (c) => c.join(code));
    else {
      const resumed = await early;
      if (resumed?.resumed.match) {
        const c = resumed.client;
        client = c;
        wireClient(c);
        menu.update(resumed.resumed.match, c.playerId);
        if (resumed.resumed.start) c.onStart.notifyObservers(resumed.resumed.start);
        else if (c.snapshot) menu.update(c.snapshot, c.playerId);
      } else resumed?.client.socket.close();
    }
  }

  // Debug handle for the browser console (desktop dev mode only).
  const toScreen = (node: { computeWorldMatrix(f: boolean): unknown; getAbsolutePosition(): Vector3 }) => {
    node.computeWorldMatrix(true);
    const cam = scene.activeCamera!;
    const vp = cam.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
    const v = Vector3.Project(
      node.getAbsolutePosition(),
      Matrix.IdentityReadOnly,
      scene.getTransformMatrix(),
      vp,
    );
    const r = canvas.getBoundingClientRect();
    return {
      x: r.left + (v.x * r.width) / engine.getRenderWidth(),
      y: r.top + (v.y * r.height) / engine.getRenderHeight(),
    };
  };
  (window as unknown as { itvr: unknown }).itvr = {
    scene,
    camera,
    toScreen,
    get rig() {
      return round?.rig;
    },
    get ic() {
      return ic;
    },
    get authority() {
      return round?.authority;
    },
    get power() {
      return round?.power;
    },
    get firmware() {
      return round?.firmware;
    },
    get client() {
      return client;
    },
  };
}

main().catch((err) => {
  console.error(err);
  setLoading(`Failed to start: ${err instanceof Error ? err.message : String(err)}`);
});
