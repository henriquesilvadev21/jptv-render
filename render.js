// Gera, no GitHub Actions, as artes (post 4:5 e story 9:16) e o story animado de 20 s das notícias que estão na fila.
// Abre a mesma página de arte que o painel usa, então o resultado é idêntico. Nenhuma chave fica neste código:
// a RENDER_KEY vem do cofre do GitHub (Secrets).
import puppeteer from 'puppeteer-core';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SITE = (process.env.SITE_URL || '').replace(/\/$/, '');
const KEY = process.env.RENDER_KEY || '';
if (!SITE || !KEY) { console.error('Faltam SITE_URL ou RENDER_KEY.'); process.exit(1); }

const chamar = async (rota, corpo) => {
  const r = await fetch(`${SITE}/agente/api/${rota}`, { method: 'POST', body: corpo, headers: { authorization: `Bearer ${KEY}` } });
  if (!r.ok) throw new Error(`${rota}: o site respondeu ${r.status}`);
  return r;
};
const dados = (a) => ({ video_id: a.video_id, image: a.video_id ? '' : a.image_url, title: a.title, summary: a.summary, editoria: a.editoriaNome, plantao: !!a.is_plantao });

const chrome = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((p) => p && fs.existsSync(p));
if (!chrome) { console.error('Chrome não encontrado.'); process.exit(1); }
const navegador = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage'] });
const pagina = await navegador.newPage();
await pagina.goto(`${SITE}/arte`, { waitUntil: 'networkidle0', timeout: 60000 });

// Teste manual: gera um story de exemplo com a trilha "jornal", confere os codecs e guarda o arquivo (não publica nada)
if (process.env.TESTE) {
  const t = await chamar('trilha?k=trilhas/jornal.mp3');
  const trilha = { tipo: t.headers.get('content-type') || 'audio/mpeg', b64: Buffer.from(await t.arrayBuffer()).toString('base64') };
  const b64 = await pagina.evaluate(async (tr) => {
    const bin = atob(tr.b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const v = await window.JPArte.video({ video_id: 'DYQoDEK3IEg', title: 'Teste do gerador no GitHub em Ibiporã', summary: '', editoria: 'Polícia' }, {}, 'https://jeffersonpinheirotv.com.br', new Blob([u], { type: tr.tipo }));
    return await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.readAsDataURL(v); });
  }, trilha);
  fs.writeFileSync('entrada.bin', Buffer.from(b64, 'base64'));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', 'entrada.bin', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-movflags', '+faststart', '-t', '20.5', 'teste.mp4'], { stdio: 'inherit' });
  console.log('ENTRADA:', execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,codec_type,width,height', '-of', 'compact', 'entrada.bin']).toString().replace(/\n/g, ' | '));
  console.log('SAIDA:', execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,codec_type,width,height,sample_rate:format=duration,size', '-of', 'compact', 'teste.mp4']).toString().replace(/\n/g, ' | '));
  await navegador.close(); process.exit(0);
}

const limite = Date.now() + 9 * 60e3;
let feitos = 0, falhas = 0;
try {
  while (Date.now() < limite && falhas < 3) {
    // 1) artes de imagem
    const p = await (await chamar('artes-pendentes')).json();
    for (const a of p.artes || []) {
      try {
        const r = await pagina.evaluate((n, o, s) => window.JPArte.makeBase64(n, o, s), dados(a), p.redes, p.site);
        const form = new FormData();
        form.append('article_id', String(a.id));
        for (const [campo, b64] of [['art_feed', r.feed], ['art_story', r.story]]) form.append(campo, new Blob([Buffer.from(b64, 'base64')], { type: 'image/jpeg' }), `${campo}.jpg`);
        await chamar('arte', form);
        console.log('Arte criada:', a.title); feitos++;
      } catch (e) { console.error('Arte falhou:', a.title, e.message); falhas++; }
    }
    // 2) story animado (só se estiver ligado no painel)
    const s = await (await chamar('story-pendente')).json();
    for (const a of s.artes || []) {
      try {
        let trilha = null;
        if (s.trilha) { const t = await chamar(`trilha?k=${encodeURIComponent(s.trilha)}`); trilha = { tipo: t.headers.get('content-type') || 'audio/mpeg', b64: Buffer.from(await t.arrayBuffer()).toString('base64') }; }
        const b64 = await pagina.evaluate(async (n, o, si, tr) => {
          let blob = null;
          if (tr) { const bin = atob(tr.b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); blob = new Blob([u], { type: tr.tipo }); }
          const v = await window.JPArte.video(n, o, si, blob);
          return await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.readAsDataURL(v); });
        }, dados(a), s.redes, s.site, trilha);
        // o Chrome grava com áudio Opus (ou em WebM): o ffmpeg refaz em H.264 + AAC, que é o que o Instagram aceita
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'story-'));
        const entrada = path.join(dir, 'entrada.bin'), saida = path.join(dir, 'story.mp4');
        fs.writeFileSync(entrada, Buffer.from(b64, 'base64'));
        execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', entrada, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-movflags', '+faststart', '-t', '20.5', saida], { stdio: 'inherit' });
        const form = new FormData();
        form.append('article_id', String(a.id));
        form.append('video', new Blob([fs.readFileSync(saida)], { type: 'video/mp4' }), 'story.mp4');
        await chamar('story-video', form);
        fs.rmSync(dir, { recursive: true, force: true });
        console.log('Story animado criado:', a.title); feitos++;
      } catch (e) { console.error('Story falhou:', a.title, e.message); falhas++; }
    }
    if (!(p.artes || []).length && !(s.artes || []).length) break;
  }
} finally { await navegador.close(); }
console.log(`Pronto: ${feitos} item(ns) gerado(s)${falhas ? `, ${falhas} falha(s)` : ''}.`);
process.exit(falhas && !feitos ? 1 : 0);
