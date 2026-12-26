// 螻･豁ｴ繝ｻ繝上ャ繧ｷ繝･繝ｻ蜈ｱ譛峨Μ繝ｳ繧ｯ縺ｫ繧医ｋ逕ｻ髱｢驕ｷ遘ｻ縺ｨ縲∬ｵｷ蜍墓凾縺ｮ迥ｶ諷句ｾｩ蜈・

import { state } from './state.js';
import { importFromShareCode } from './share.js';
import { saveChannels } from './storage.js';
import { rs } from './reactions-state.js';
import { renderSidebar } from './sidebar.js';
import { openModalReactions } from './reactions-view.js';
import { currentView, parseHash, showView } from './router.js';

export function initNavigation({ selectChannel }) {
  // --- アドレスバーでのハッシュ直接編集 ---
  window.addEventListener('hashchange', async function() {
    const st = parseHash();
    rs.suppressHistory = true;
    try {
      if (!st.channelKey || !state.channels[st.channelKey]) {
        state.currentChannelKey = null;
        state.allVideos = [];
        document.querySelectorAll('.sidebar-channel-item').forEach(el => el.classList.remove('active'));
        document.getElementById('chAvatar').style.display = 'none';
        document.getElementById('chName').style.display = 'none';
        document.getElementById('chTabs').style.display = 'none';
        document.getElementById('catFilter').style.display = 'none';
        showView('welcome');
      } else {
        if (st.channelKey !== state.currentChannelKey) {
          await selectChannel(st.channelKey);
        }
        if (st.view && st.view !== currentView) {
          showView(st.view);
        }
      }
    } finally {
      rs.suppressHistory = false;
    }
  });

  // --- ブラウザ戻る/進む ---
  window.addEventListener('popstate', async function(e) {
    const st = e.state || parseHash();
    rs.suppressHistory = true;
    try {
      if (!st.channelKey || st.view === 'welcome') {
        state.currentChannelKey = null;
        state.allVideos = [];
        document.querySelectorAll('.sidebar-channel-item').forEach(el => el.classList.remove('active'));
        document.getElementById('chAvatar').style.display = 'none';
        document.getElementById('chName').style.display = 'none';
        document.getElementById('chTabs').style.display = 'none';
        document.getElementById('catFilter').style.display = 'none';
        showView('welcome');
      } else {
        if (st.channelKey !== state.currentChannelKey) {
          await selectChannel(st.channelKey);
        }
        const view = st.view || 'list';
        if (view === 'reaction') {
          if (st.vid) {
            const v = (state.allVideos || []).find(x => x.id === st.vid);
            if (v) { rs.isPlaylistSwitch = true; openModalReactions(v); }
            else { showView('reaction'); }
          } else {
            showView('reaction');
          }
        } else if (view !== currentView) {
          showView(view);
        }
      }
    } finally {
      rs.suppressHistory = false;
    }
  });

  // --- 共有リンク（#s=XXXXXXXX）を検出してインポート ---
  (async function _checkShareLink() {
    const m = location.hash.match(/^#s=([A-Za-z0-9]{8})$/);
    if (!m) return;
    history.replaceState(null, '', location.pathname);
    await importFromShareCode(m[1]);
  })();

  // --- URL ハッシュから初期状態を復元 ---
  (async function _restoreFromUrl() {
    const st = parseHash();
    if (st.channelKey && state.channels[st.channelKey]) {
      // await 前にタブ active を正しく設定（FOUC防止: selectChannel が chTabs を表示する前に正しいタブを active にしておく）
      if (st.view) {
        document.querySelectorAll('.ch-tab').forEach(btn => {
          btn.classList.toggle('active', btn.dataset.view === st.view);
        });
      }
      rs.suppressHistory = true;
      try {
        await selectChannel(st.channelKey);
        if (st.view === 'reaction' && st.vid) {
          const v = (state.allVideos || []).find(x => x.id === st.vid);
          if (v) { rs.isPlaylistSwitch = true; openModalReactions(v); }
          else { showView('reaction'); }
        } else if (st.view && st.view !== currentView) {
          showView(st.view);
        }
      } finally {
        rs.suppressHistory = false;
      }
      history.replaceState(
        { channelKey: state.currentChannelKey, view: currentView, vid: currentView === 'reaction' ? (rs.currentVideoId || null) : null },
        '',
        location.hash || '#'
      );
    } else {
      showView('welcome');
      history.replaceState({ channelKey: null, view: 'welcome', vid: null }, '', location.pathname + location.search);
    }
  })();

  // タイトルクリック → welcome 画面へ戻る
  document.querySelector('.app-logo').addEventListener('click', function() {
    state.currentChannelKey = null;
    state.allVideos = [];
    document.querySelectorAll('.sidebar-channel-item').forEach(el => el.classList.remove('active'));
    document.getElementById('chAvatar').style.display = 'none';
    document.getElementById('chName').style.display = 'none';
    document.getElementById('chTabs').style.display = 'none';
    document.getElementById('catFilter').style.display = 'none';
    showView('welcome');
  });

  // チャンネルヘッダー（アバター・チャンネル名）クリック → YouTube を別タブで開く
  function _openChannelOnYouTube() {
    if (!state.currentChannelKey) return;
    const ch = state.channels[state.currentChannelKey];
    if (!ch) return;
    const url = ch.handle
      ? 'https://www.youtube.com/' + ch.handle
      : 'https://www.youtube.com/channel/' + state.currentChannelKey;
    window.open(url, '_blank', 'noopener');
  }
  document.getElementById('chAvatar').addEventListener('click', _openChannelOnYouTube);
  document.getElementById('chName').addEventListener('click', _openChannelOnYouTube);

  // サーバーのチャンネルリストでローカルのメタ情報を更新（新規追加は行わない）
  (async function _syncChannelsFromServer() {
    try {
      const res = await fetch('/api/channels');
      if (!res.ok) return;
      const serverChannels = await res.json();
      let changed = false;
      for (const sc of serverChannels) {
        if (!state.channels[sc.channel_id]) continue; // ローカルにないチャンネルは追加しない
        const ch = state.channels[sc.channel_id];
        if (ch.handle !== sc.handle || ch.displayName !== sc.title || ch.avatar !== sc.icon_url) {
          ch.handle      = sc.handle;
          ch.displayName = sc.title;
          ch.avatar      = sc.icon_url;
          changed = true;
        }
      }
      if (changed) {
        saveChannels();
        renderSidebar();
      }
    } catch { /* サイレント失敗 */ }
  })();
}
