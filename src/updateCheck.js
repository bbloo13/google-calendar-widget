// 새 버전 알림: 켤 때와 켜 둔 동안 가끔 GitHub(원격 저장소)에 새 커밋이 있는지 보고,
// 있으면 위젯 옆에 이 위젯 색으로 꾸민 작은 팝업을 띄운다. [업데이트]를 누를 때만 받는다.
//
//   const { setupUpdateCheck } = require('./updateCheck');
//   setupUpdateCheck({ getWindow: () => mainWindow, appName: '캘린더', theme: { accent: '#7fb5ff', ... } });
//
// - 확인은 `git fetch` 한 번이라 가볍고, 인터넷이 없거나 실패하면 조용히 넘어간다. 로그인 창은 절대 띄우지 않는다.
// - [나중에]를 누른 버전은 기억해서 다시 띄우지 않는다(더 새 버전이 오면 다시 뜬다).
// - 이 PC에 커밋 안 한 변경이나 올리지 않은 커밋이 있으면 받지 않고 이유만 보여 준다(`git pull --ff-only` 만 쓴다).
// - package.json / package-lock.json 이 바뀌었으면 npm install 후 다시 시작한다.
// 이 파일은 bbloo13 의 Electron 위젯들에 같은 내용으로 들어 있다. 고칠 때는 함께 고친다.
const { app, BrowserWindow, screen } = require('electron');
const { execFile, exec } = require('child_process');
const fs = require('fs');
const path = require('path');

const FIRST_DELAY = 20 * 1000;          // 켜자마자 하면 시작 작업과 겹친다
const INTERVAL = 3 * 60 * 60 * 1000;    // 켜 둔 채로도 3시간마다

const DEFAULT_THEME = {
  bg: 'rgba(20, 20, 24, 0.92)', border: 'rgba(255, 255, 255, 0.10)', text: '#e8e8ea', dim: '#8f8fa3',
  accent: '#7fb5ff', accentInk: '#0f1116', button: 'rgba(255, 255, 255, 0.08)', buttonHover: 'rgba(255, 255, 255, 0.14)',
  radius: 14, font: "'Segoe UI', 'Malgun Gothic', sans-serif", shadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
};

function setupUpdateCheck({ getWindow, appName = '', theme = {}, repoDir = app.getAppPath(), log = () => {}, firstDelay = FIRST_DELAY }) {
  const T = { ...DEFAULT_THEME, ...theme };
  const stateFile = path.join(app.getPath('userData'), 'update-check.json');
  let popup = null, busy = false, info = null, waiting = false;

  const git = (args, timeout = 30000) => new Promise((resolve, reject) => {
    execFile('git', args, {
      cwd: repoDir, timeout, windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },   // 비공개 저장소라도 로그인 창을 띄우지 않는다
    }, (err, out) => (err ? reject(err) : resolve(String(out).trim())));
  });
  const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; } };
  const writeState = s => { try { fs.writeFileSync(stateFile, JSON.stringify(s)); } catch {} };
  const versionOf = text => { try { return String(JSON.parse(text).version || ''); } catch { return ''; } };
  const isDateVer = v => /^\d{8}(\.\d+)?$/.test(v);

  async function check() {
    if (busy || popup || waiting || !fs.existsSync(path.join(repoDir, '.git'))) return;
    try {
      await git(['fetch', '--quiet', 'origin'], 60000);
      const behind = +(await git(['rev-list', '--count', 'HEAD..@{u}']));
      if (!behind) return;
      const remote = await git(['rev-parse', '@{u}']);
      if (readState().skipped === remote) return;
      let cur = '', next = '';
      try { cur = versionOf(fs.readFileSync(path.join(repoDir, 'package.json'), 'utf8')); } catch {}
      try { next = versionOf(await git(['show', '@{u}:package.json'])); } catch {}
      if (!isDateVer(next) || next === cur) {         // 날짜 버전이 아니면 커밋 날짜로 보여 준다
        cur = await git(['log', '-1', '--format=%cs', 'HEAD']);
        next = await git(['log', '-1', '--format=%cs', '@{u}']);
        if (cur === next) { cur = ''; next = `새 커밋 ${behind}개`; }   // 같은 날 올린 커밋이면 날짜가 같아 보여서
      }
      const subject = (await git(['log', '-1', '--format=%s', '@{u}'])).replace(/^v?\d{8}(\.\d+)?:\s*/, '');
      info = { remote, cur, next, behind, subject };
      log(`update available: ${cur} -> ${next} (${behind} commits)`);
      show();
    } catch (e) { log(`update check skipped: ${e.message}`); }
  }

  // ---------------------------------------------------------------- 팝업
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function html() {
    return `<!doctype html><meta charset="utf-8"><style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      html, body { background: transparent; overflow: hidden; user-select: none; }
      body { padding: 8px; font-family: ${T.font}; color: ${T.text}; font-size: 12px; word-break: keep-all; }
      .card { background: ${T.bg}; border: 1px solid ${T.border}; border-radius: ${T.radius}px; box-shadow: ${T.shadow};
              padding: 12px 12px 10px 14px; -webkit-app-region: drag; }
      .top { display: flex; align-items: center; gap: 7px; }
      .dot { width: 7px; height: 7px; border-radius: 50%; background: ${T.accent}; flex: none; }
      .title { flex: 1; font-weight: 600; font-size: 12.5px; }
      .x { -webkit-app-region: no-drag; cursor: pointer; color: ${T.dim}; font-size: 14px; line-height: 1; padding: 2px 4px; border-radius: 6px; }
      .x:hover { color: ${T.text}; background: ${T.button}; }
      .ver { margin-top: 7px; font-variant-numeric: tabular-nums; }
      .ver b { color: ${T.accent}; font-weight: 600; }
      .sub { margin-top: 3px; color: ${T.dim}; font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .btns { margin-top: 10px; display: flex; justify-content: flex-end; gap: 6px; }
      button { -webkit-app-region: no-drag; border: 0; font: inherit; font-size: 11.5px; padding: 5px 11px; border-radius: ${Math.max(6, T.radius - 6)}px;
               background: ${T.button}; color: ${T.text}; cursor: pointer; }
      button:hover { background: ${T.buttonHover}; }
      button.go { background: ${T.accent}; color: ${T.accentInk}; font-weight: 600; }
      button.go:hover { filter: brightness(1.08); }
      .msg { margin-top: 7px; color: ${T.dim}; }
      .spin { display: inline-block; width: 10px; height: 10px; border: 2px solid ${T.dim}; border-top-color: ${T.accent}; border-radius: 50%;
              animation: r .8s linear infinite; vertical-align: -1px; margin-right: 6px; }
      @keyframes r { to { transform: rotate(360deg); } }
      [hidden] { display: none !important; }
    </style><div class="card">
      <div class="top"><i class="dot"></i><div class="title">${esc(appName ? appName + ' 새 버전' : '새 버전이 있어요')}</div><div class="x" onclick="document.title='later:'+Date.now()">✕</div></div>
      <div id="ask">
        <div class="ver">${info.cur ? esc(info.cur) + ' → ' : ''}<b>${esc(info.next)}</b></div>
        ${info.subject ? `<div class="sub" title="${esc(info.subject)}">${esc(info.subject)}</div>` : ''}
        <div class="btns"><button onclick="document.title='later:'+Date.now()">나중에</button><button class="go" onclick="document.title='apply:'+Date.now()">업데이트</button></div>
      </div>
      <div id="state" hidden><div class="msg" id="msg"></div><div class="btns" id="closeRow" hidden><button onclick="document.title='close:'+Date.now()">닫기</button></div></div>
    </div>`;
  }

  function place() {
    const win = getWindow && getWindow();
    if (!popup || popup.isDestroyed() || !win || win.isDestroyed()) return;
    const b = win.getBounds(), p = popup.getBounds();
    const wa = screen.getDisplayMatching(b).workArea;
    let x = b.x + b.width - p.width, y = b.y + b.height - 2;            // 기본: 위젯 아래, 오른쪽 끝 맞춤
    if (y + p.height > wa.y + wa.height) y = b.y - p.height + 2;          // 아래가 모자라면 위
    if (y < wa.y) { y = b.y + 44; x -= 12; }                              // 둘 다 모자라면(큰 창) 창 안쪽 오른쪽 위에, 창 단추는 피해서
    x = Math.min(Math.max(x, wa.x), wa.x + wa.width - p.width);
    popup.setPosition(Math.round(x), Math.round(y));
  }

  function setState(text, { spin = false, closable = false } = {}) {
    if (!popup || popup.isDestroyed()) return;
    popup.webContents.executeJavaScript(`
      document.getElementById('ask').hidden = true; document.getElementById('state').hidden = false;
      document.getElementById('msg').innerHTML = ${JSON.stringify((spin ? '<i class="spin"></i>' : '') + esc(text))};
      document.getElementById('closeRow').hidden = ${!closable};
      document.body.scrollHeight`).then(fit).catch(() => {});
  }

  function fit(h) {
    if (!popup || popup.isDestroyed()) return;
    const [w] = popup.getSize();
    // 크기 고정 창은 처음 한 번만 커지고 이후 setSize 를 무시한다(Windows) → 잠깐 풀고 맞춘다.
    // 내용보다 큰 투명 창이 위젯 위를 덮어 클릭을 먹지 않게 꼭 내용 높이로 맞춘다
    popup.setResizable(true); popup.setSize(w, Math.ceil(h)); popup.setResizable(false);
    place();
  }

  function show() {
    const win = getWindow && getWindow();
    if (!win || win.isDestroyed() || popup) return;
    if (!win.isVisible()) {                    // 트레이에 숨어 있으면 위젯을 다시 열 때 띄운다
      if (!waiting) { waiting = true; win.once('show', () => { waiting = false; setTimeout(show, 400); }); }
      return;
    }
    popup = new BrowserWindow({
      width: 280, height: 120, show: false, frame: false, transparent: true, resizable: false, skipTaskbar: true,
      parent: win, alwaysOnTop: win.isAlwaysOnTop(), minimizable: false, maximizable: false, fullscreenable: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    popup.setMenu(null);
    popup.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html()));
    popup.webContents.once('did-finish-load', async () => {
      try { fit(await popup.webContents.executeJavaScript('document.body.scrollHeight')); } catch {}
      if (popup && !popup.isDestroyed()) popup.showInactive();
    });
    popup.on('page-title-updated', (e, title) => { e.preventDefault(); onAction(title.split(':')[0]); });
    const follow = () => place();
    win.on('move', follow);
    popup.on('closed', () => { popup = null; if (!win.isDestroyed()) win.removeListener('move', follow); });
  }

  function close() { if (popup && !popup.isDestroyed()) popup.close(); popup = null; }

  async function onAction(a) {
    if (a === 'later') { if (info) writeState({ ...readState(), skipped: info.remote }); close(); return; }
    if (a === 'close') { close(); return; }
    if (a !== 'apply' || busy) return;
    busy = true;
    try {
      const dirty = await git(['status', '--porcelain', '--untracked-files=no']);
      const ahead = +(await git(['rev-list', '--count', '@{u}..HEAD']));
      if (dirty || ahead) {
        setState(dirty ? '이 PC에 커밋하지 않은 변경이 있어 업데이트하지 않았습니다.' : '이 PC에만 있는 커밋이 있어 업데이트하지 않았습니다.', { closable: true });
        busy = false; return;
      }
      setState('받는 중…', { spin: true });
      const before = await git(['rev-parse', 'HEAD']);
      await git(['pull', '--ff-only', '--quiet'], 120000);
      const changed = (await git(['diff', '--name-only', before, 'HEAD'])).split('\n');
      if (changed.some(f => f === 'package.json' || f === 'package-lock.json')) {
        setState('패키지 설치 중…', { spin: true });
        try {
          await new Promise((res, rej) => exec('npm install --no-audit --no-fund', { cwd: repoDir, timeout: 600000, windowsHide: true },
            err => (err ? rej(err) : res())));
        } catch (e) {
          log(`npm install failed: ${e.message}`);
          setState('받았지만 패키지 설치에 실패했습니다. 이 폴더에서 npm install 을 실행한 뒤 다시 켜 주세요.', { closable: true });
          busy = false; return;
        }
      }
      setState('다시 시작하는 중…', { spin: true });
      log('updated, relaunching');
      setTimeout(() => { app.relaunch(); app.quit(); setTimeout(() => app.exit(0), 4000); }, 500);
    } catch (e) {
      log(`update failed: ${e.message}`);
      setState('업데이트하지 못했습니다. 인터넷 연결을 확인해 주세요.', { closable: true });
      busy = false;
    }
  }

  setTimeout(check, firstDelay);
  setInterval(check, INTERVAL);
  return { check };
}

module.exports = { setupUpdateCheck };
