import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHmac } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const DAY = 86_400_000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tidy = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const clip = (value, limit) => {
  const chars = Array.from(tidy(value));
  return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : chars.join('');
};
export const isoDay = date => new Date(date).toISOString().slice(0, 10);
export const daysAgo = (now, days) => isoDay(new Date(+now - days * DAY));

export function plainXml(value = '') {
  return tidy(String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;'))
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (whole, n) => {
      const code = n[0].toLowerCase() === 'x' ? parseInt(n.slice(1), 16) : Number(n);
      return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    })
    .replace(/&(lt|gt|quot|apos|amp);/g, (_, name) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[name]));
}

export function safeUrl(value) {
  try {
    const u = new URL(value);
    return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password ? u.href : '';
  } catch { return ''; }
}

export function arxivId(value = '') {
  const m = String(value).match(/(?:arxiv\.org\/(?:abs|pdf)\/|arxiv(?:\.org)?:)([a-z-]+\/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?/i);
  return m ? m[1].toLowerCase() : '';
}

export function doiId(value = '') {
  return tidy(value).toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '').replace(/^doi:\s*/, '');
}

export function titleKey(value) {
  return tidy(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function identities(p) {
  return [p.arxiv && `arxiv:${p.arxiv}`, p.doi && `doi:${p.doi}`, `title:${titleKey(p.title)}`].filter(Boolean);
}

function codeUrls(text) {
  return [...new Set((String(text).match(/https?:\/\/[^\s<>"']+/g) || [])
    .map(s => s.replace(/[.,;:)\]}]+$/, ''))
    .filter(s => {
      try { return ['github.com', 'gitlab.com', 'huggingface.co'].includes(new URL(s).hostname.toLowerCase()); }
      catch { return false; }
    }))].slice(0, 2);
}

export function parseArxiv(xml) {
  if (!/<(?:\w+:)?feed\b/.test(xml)) throw new Error('arXiv 未返回 Atom 数据');
  const tag = (s, name) => plainXml(s.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i'))?.[1] || '');
  return [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/g)].map(([, entry]) => {
    const id = arxivId(tag(entry, 'id'));
    if (!id) throw new Error('arXiv 返回错误条目或无法识别的论文编号');
    const abstract = tag(entry, 'summary').replace(/^arxiv:\S+\s+Announce Type:\s*[\w-]+\s+Abstract:\s*/i, '');
    return {
      title: tag(entry, 'title'), abstract, date: tag(entry, 'published').slice(0, 10),
      venue: tag(entry, 'arxiv:journal_ref') || 'arXiv', formal: false,
      doi: doiId(tag(entry, 'arxiv:doi')), arxiv: id,
      url: `https://arxiv.org/abs/${id}`, pdf: `https://arxiv.org/pdf/${id}`,
      origins: ['arXiv'], code: codeUrls(abstract),
    };
  });
}

function restoreAbstract(index) {
  const words = [];
  for (const [word, positions] of Object.entries(index || {})) {
    for (const pos of positions) if (Number.isInteger(pos) && pos >= 0 && pos < 100_000) words[pos] = word;
  }
  return tidy(words.join(' '));
}

export function fromOpenAlex(w) {
  const locations = [w.primary_location, ...(w.locations || [])].filter(Boolean);
  const formalLocation = locations.find(l => ['journal', 'conference'].includes(l.source?.type));
  const selected = formalLocation || w.primary_location || {};
  const abstract = restoreAbstract(w.abstract_inverted_index);
  const links = locations.flatMap(l => [l.landing_page_url, l.pdf_url]).filter(Boolean);
  return {
    title: tidy(w.title), abstract, date: w.publication_date,
    venue: selected.source?.display_name || 'OpenAlex（出处待核实）',
    formal: Boolean(formalLocation), doi: doiId(w.doi),
    arxiv: links.map(arxivId).find(Boolean) || '',
    url: safeUrl(selected.landing_page_url) || safeUrl(w.doi) || safeUrl(w.id),
    pdf: safeUrl(selected.pdf_url), origins: ['OpenAlex'], code: codeUrls(abstract),
  };
}

function crossrefDate(w) {
  const candidates = ['published-online', 'published-print', 'published', 'issued']
    .map(key => w[key]?.['date-parts']?.[0]).filter(Boolean)
    .map(parts => parts.map((n, i) => String(n).padStart(i ? 2 : 4, '0')).join('-'));
  // Prefer the earliest electronic/print release over a future issue date.
  const date = candidates.sort()[0] || '';
  return date.length === 4 ? `${date}-01-01` : date.length === 7 ? `${date}-01` : date;
}

export function fromCrossref(w) {
  const abstract = plainXml(w.abstract || '');
  return {
    title: tidy(w.title?.[0]), abstract, date: crossrefDate(w),
    venue: tidy(w['container-title']?.[0]) || 'Crossref',
    formal: ['journal-article', 'proceedings-article'].includes(w.type),
    doi: doiId(w.DOI), arxiv: '', url: safeUrl(w.URL) || (w.DOI ? `https://doi.org/${doiId(w.DOI)}` : ''),
    pdf: '', origins: ['Crossref'], code: codeUrls(abstract),
  };
}

export function mergePapers(papers) {
  // Union by exact DOI, version-independent arXiv ID or normalized exact title.
  // Transitive merges retain all identifiers so later versions are recognized.
  const groups = [];
  for (const p of papers.filter(p => p.title && p.date && p.url)) {
    const aliases = new Set(identities(p));
    const matches = groups.filter(g => [...aliases].some(k => g.aliases.has(k)));
    const all = [p, ...matches.flatMap(g => g.items)];
    for (const g of matches) {
      for (const k of g.aliases) aliases.add(k);
      groups.splice(groups.indexOf(g), 1);
    }
    groups.push({ aliases, items: all });
  }
  return groups.map(({ aliases, items }) => {
    const best = items.find(p => p.formal) || items[0];
    const longest = [...items].sort((a, b) => b.abstract.length - a.abstract.length)[0];
    return {
      ...best, abstract: longest.abstract,
      doi: items.find(p => p.doi)?.doi || '', arxiv: items.find(p => p.arxiv)?.arxiv || '',
      firstDate: items.map(p => p.date).sort()[0],
      pdf: items.find(p => p.pdf)?.pdf || '',
      origins: [...new Set(items.flatMap(p => p.origins))],
      code: [...new Set(items.flatMap(p => p.code))].slice(0, 2),
      aliases: [...aliases],
    };
  });
}

export function rankPaper(p, config, now = new Date()) {
  const title = tidy(p.title);
  const text = `${title} ${p.abstract}`;
  const hit = pattern => new RegExp(pattern, 'i').test(text);
  const llm = hit(config.model_patterns.llm);
  // Multimodal and CLIP also occur in medicine/chemistry; require model context.
  const vlm = hit(config.model_patterns.vlm) || (llm && /multi[ -]?modal/i.test(text)) ||
    (/\bclip\b/i.test(text) && /contrastive language|text[ -]image|image[ -]text|vision[ -]language/i.test(text));
  const tags = Object.entries(config.security_patterns).filter(([, pattern]) => hit(pattern)).map(([label]) => label);
  const strongSecurity = Object.entries(config.security_patterns)
    .some(([label, pattern]) => label !== '安全对齐与拒答' && hit(pattern));
  // Generic clinical/public safety in an abstract is insufficient evidence of model-security research.
  const securityContext = strongSecurity || hit(config.explicit_safety_pattern) ||
    /\bsafety\b|\bsecurity\b|\bunsafe\b|\bharmful\b|uncensor/i.test(title);
  const age = (+now - Date.parse(p.date)) / DAY;
  if ((!vlm && !llm) || !tags.length || !securityContext || !Number.isFinite(age) || age < -1 || age > config.publication_lookback_days) return null;
  const repr = hit(config.representation_pattern);
  const shared = hit(config.shared_pattern);
  const core = vlm && repr;
  const venueText = p.venue || '';
  const preferred = config.preferred_venues.find(([, pattern]) => new RegExp(pattern, 'i').test(venueText));
  let score = 25 + (vlm ? 10 : 0) + Math.min(tags.length, 3) * 3;
  if (repr) score += vlm ? 30 : 20;
  if (repr && shared) score += 15;
  if (preferred) score += ['TIFS', 'TDSC', 'TPAMI'].includes(preferred[0]) ? 10 : 6;
  if (/jailbreak|adversarial|prompt injection|refusal|safety/i.test(title)) score += 8;
  score += Math.max(0, 10 - Math.max(0, age) / 9);
  const reasons = [vlm ? 'VLM/多模态模型' : 'LLM/语言模型', ...tags];
  if (repr) reasons.push('安全表征/子空间/内部机制');
  if (repr && shared) reasons.push('共享或跨模型/模态迁移线索');
  if (preferred) reasons.push(`关注来源 ${preferred[0]}`);
  return {
    ...p, score: Math.round(score * 10) / 10,
    tier: core ? '优先：VLM 安全表征' : repr ? '相关：LLM 安全表征' : '拓展：LLM/VLM 安全',
    reasons, preferredVenue: preferred?.[0] || '',
    survey: /\bsurvey\b|systematic review|comprehensive review/i.test(title),
  };
}

export function selectNew(papers, state, config, now = new Date()) {
  const candidates = papers.map(p => rankPaper(p, config, now)).filter(Boolean).map(p => {
    const seen = p.aliases.map(k => state.papers[k]).filter(Boolean);
    if (!seen.length) return { ...p, publicationUpdate: false };
    // Notify once when a previously delivered preprint obtains publication metadata.
    if (p.formal && seen.every(s => !s.formal)) return { ...p, publicationUpdate: true };
    return null;
  }).filter(Boolean).sort((a, b) => b.score - a.score || b.date.localeCompare(a.date));
  let surveys = 0;
  const selected = [];
  for (const p of candidates) {
    if (p.survey && surveys >= config.max_surveys) continue;
    selected.push(p);
    if (p.survey) surveys++;
    if (selected.length >= config.daily_limit) break;
  }
  return { selected, eligible: candidates.length };
}

let lastArxivRequest = 0;
export async function requestText(url, { attempts = 3, timeoutMs = 30_000 } = {}) {
  const host = new URL(url).hostname;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      if (host === 'export.arxiv.org') {
        await sleep(Math.max(0, 3200 - (Date.now() - lastArxivRequest)));
        lastArxivRequest = Date.now();
      }
      const response = await fetch(url, {
        headers: { 'User-Agent': 'LLMVLMSecurityDigest/1.0 (academic paper discovery)', Accept: 'application/json, application/atom+xml, application/xml' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        const err = new Error(`${host} HTTP ${response.status}`);
        if ([400, 401, 403, 404].includes(response.status)) throw Object.assign(err, { permanent: true });
        throw err;
      }
      return await response.text();
    } catch (err) {
      if (err.permanent || attempt + 1 >= attempts) {
        // Never include full request URLs: they may contain an API key.
        throw new Error(err.permanent ? err.message : `${host} 请求失败或超时`);
      }
      await sleep(1500 * (attempt + 1));
    }
  }
}

export async function collect(config, now, { quick = false } = {}) {
  const papers = [], warnings = [], sources = [];
  const maxPages = quick ? 1 : config.max_pages;
  const pageSize = quick ? 15 : config.per_page;
  const get = url => requestText(url, quick ? { attempts: 1, timeoutMs: 10_000 } : {});
  async function source(name, task) {
    const start = papers.length;
    console.log(`正在检索 ${name}…`);
    try {
      await task();
      sources.push({ name, count: papers.length - start });
      console.log(`${name} 返回 ${papers.length - start} 条候选。`);
    } catch (err) {
      warnings.push(`${name}：${err.message}`);
      console.log(`${name} 未完成，已记录检索提示。`);
    }
  }
  await source('arXiv 官方订阅', async () => {
    papers.push(...parseArxiv(await get(config.arxiv_rss_url)));
  });
  if (!sources.some(s => s.name === 'arXiv 官方订阅')) await source('arXiv API 备用', async () => {
    for (const query of config.arxiv_queries) {
      for (let page = 0; page < maxPages; page++) {
        const url = new URL('https://export.arxiv.org/api/query');
        const range = `submittedDate:[${daysAgo(now, config.arxiv_lookback_days).replaceAll('-', '')}0000 TO ${isoDay(now).replaceAll('-', '')}2359]`;
        url.search = new URLSearchParams({ search_query: `(${query}) AND ${range}`, sortBy: 'submittedDate', sortOrder: 'descending', start: String(page * pageSize), max_results: String(pageSize) });
        const items = parseArxiv(await get(url));
        papers.push(...items);
        if (items.length < pageSize) break;
        if (page + 1 === maxPages && !quick) warnings.push('arXiv 达到单次抓取上限，候选可能未取完。');
      }
    }
  });
  await source('OpenAlex', async () => {
    for (const query of config.openalex_queries) {
      for (let page = 1; page <= maxPages; page++) {
        const url = new URL('https://api.openalex.org/works');
        const params = {
          'search.title_and_abstract': query,
          filter: `from_publication_date:${daysAgo(now, config.publication_lookback_days)},to_publication_date:${isoDay(now)},is_retracted:false`,
          sort: 'publication_date:desc', per_page: String(pageSize), page: String(page),
          select: 'id,title,publication_date,doi,abstract_inverted_index,primary_location,locations,type',
        };
        if (process.env.OPENALEX_API_KEY) params.api_key = process.env.OPENALEX_API_KEY;
        url.search = new URLSearchParams(params);
        const data = JSON.parse(await get(url));
        if (!Array.isArray(data.results)) throw new Error('返回数据格式不正确');
        papers.push(...data.results.map(fromOpenAlex));
        if (data.results.length < pageSize) break;
        if (page === maxPages && !quick && data.meta?.count > page * pageSize) warnings.push('OpenAlex 有查询达到抓取上限，候选可能未取完。');
      }
    }
  });
  for (const journal of config.journals) {
    await source(`Crossref ${journal.name}`, async () => {
      const url = new URL(`https://api.crossref.org/journals/${journal.issn}/works`);
      // Index-date window catches journal records deposited after their publication date.
      url.search = new URLSearchParams({
        filter: `from-index-date:${daysAgo(now, config.crossref_index_lookback_days)}`,
        sort: 'indexed', order: 'desc', rows: String(quick ? 15 : 100),
      });
      const data = JSON.parse(await get(url));
      const items = data.message?.items;
      if (!Array.isArray(items)) throw new Error('返回数据格式不正确');
      papers.push(...items.filter(w => !w['update-to']?.some(u => u.type === 'retraction')).map(fromCrossref));
      if (!quick && data.message['total-results'] > 100) warnings.push(`Crossref ${journal.name} 最近索引更新超过 100 条，未穷尽；另有 OpenAlex 检索补充。`);
    });
  }
  return { papers, sources, warnings };
}

export function buildText(selected, config, now, { sources = [], warnings = [], eligible = 0 } = {}, abstractLimit = 420) {
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: config.timezone }).format(now);
  const lines = [
    `${config.name}｜${day}`, '重点：VLM 安全共享表征；兼顾 LLM/VLM 攻击与防御',
    `本次推荐 ${selected.length} 篇；尚未推送的相关候选 ${eligible} 篇。`,
    '范围：近期发表/收录且尚未推送；匹配理由来自题目和摘要的规则筛选。', '',
  ];
  selected.forEach((p, i) => {
    lines.push(`${i + 1}. ${clip(p.title, 250)}`, `[${p.tier}]${p.publicationUpdate ? '【正式发表更新】' : ''}`);
    lines.push(`日期：${p.date}｜${p.formal ? '数据库标注正式发表' : p.arxiv ? 'arXiv 预印本' : '发表状态待核实'}｜${clip(p.preferredVenue || p.venue, 160)}`);
    if (p.firstDate && p.firstDate !== p.date) lines.push(`已知最早版本：${p.firstDate}`);
    lines.push(`匹配点：${p.reasons.join('；')}`);
    lines.push(p.abstract ? `摘要节选（原文）：${clip(p.abstract, abstractLimit)}` : '该数据源未提供摘要，匹配依据仅为标题，建议先核实原文。');
    lines.push(`论文：${p.url}`);
    if (p.arxiv && !p.url.includes('arxiv.org')) lines.push(`预印本：https://arxiv.org/abs/${p.arxiv}`);
    for (const link of p.code) lines.push(`摘要中的代码/模型链接（未核实可用性）：${link}`);
    lines.push('');
  });
  if (!selected.length) lines.push('本次没有尚未推送的匹配论文。数据源正常返回不代表当天全领域无新论文。', '');
  lines.push(`数据源：${sources.map(s => `${s.name} ${s.count} 条`).join('；') || '无成功数据源'}`);
  if (warnings.length) lines.push(`检索提示：${warnings.map(w => clip(w, 180)).join('；')}`);
  lines.push('期刊/会议以数据库记录为准，可能有收录延迟；筛选结果不等同于人工学术评审。');
  return lines.join('\n');
}

export function buildPayload(selected, config, now, metadata) {
  for (const limit of [420, 260, 120, 60]) {
    const payload = { msg_type: 'text', content: { text: buildText(selected, config, now, metadata, limit) } };
    if (Buffer.byteLength(JSON.stringify(payload), 'utf8') < 18_500) return payload;
  }
  throw new Error('消息过长，未发送；请减少 daily_limit。');
}

export async function sendFeishu(payload, env = process.env, fetchImpl = fetch) {
  const webhook = env.FEISHU_WEBHOOK;
  if (!webhook) throw new Error('请先设置 FEISHU_WEBHOOK Secret。');
  let url;
  try { url = new URL(webhook); } catch { throw new Error('FEISHU_WEBHOOK 不是有效地址。'); }
  if (url.origin !== 'https://open.feishu.cn' || !/^\/open-apis\/bot\/v2\/hook\/[A-Za-z0-9._~-]+$/.test(url.pathname) || url.search || url.hash) {
    throw new Error('FEISHU_WEBHOOK 应为飞书官方的自定义机器人地址。');
  }
  const body = structuredClone(payload);
  if (env.FEISHU_SIGNING_SECRET) {
    body.timestamp = String(Math.floor(Date.now() / 1000));
    body.sign = createHmac('sha256', `${body.timestamp}\n${env.FEISHU_SIGNING_SECRET}`).update('').digest('base64');
  }
  let response, data;
  try {
    // No automatic POST retry: a timed-out response may already have delivered.
    response = await fetchImpl(webhook, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(25_000),
    });
    data = await response.json();
  } catch { throw new Error('飞书发送失败或结果不确定，请先看群消息；本次不会记录为已推送。'); }
  const code = data.code ?? data.StatusCode;
  if (!response.ok || code !== 0) throw new Error(`飞书拒绝消息（HTTP ${response.status}，错误码 ${String(code).replace(/[^0-9-]/g, '').slice(0, 12) || '未知'}）；检查机器人关键词、签名或 IP 白名单。`);
}

export function markDelivered(state, selected, now) {
  const next = structuredClone(state);
  for (const p of selected) for (const key of p.aliases) next.papers[key] = { sent_at: now.toISOString(), formal: p.formal };
  next.last_success = now.toISOString();
  return next;
}

async function readState(path) {
  let raw;
  try { raw = await readFile(path, 'utf8'); }
  catch (err) { if (err.code === 'ENOENT') return { version: 1, papers: {}, last_success: null }; throw err; }
  const state = JSON.parse(raw);
  if (state.version !== 1 || !state.papers || Array.isArray(state.papers)) throw new Error('去重记录格式异常，请恢复 data/state.json，避免重复推送。');
  return state;
}

export async function main(args = process.argv.slice(2)) {
  const modeArg = args.indexOf('--mode');
  const mode = args.includes('--dry-run') ? 'preview' : modeArg >= 0 ? args[modeArg + 1] : 'run';
  if (!['preview', 'run', 'test'].includes(mode)) throw new Error('mode 必须为 preview / run / test。');
  if (mode === 'test') {
    await sendFeishu({ msg_type: 'text', content: { text: '论文推送测试：LLM/VLM 安全日报已连接成功。下一步运行 run 模式即可检索并推送真实论文。' } });
    console.log('飞书测试成功。');
    return;
  }
  if (mode === 'run' && !process.env.FEISHU_WEBHOOK) throw new Error('尚未设置 FEISHU_WEBHOOK；可先用 preview 模式。');
  const config = JSON.parse(await readFile(join(ROOT, 'config.json'), 'utf8'));
  if (!Number.isInteger(config.daily_limit) || config.daily_limit < 1 || config.daily_limit > 10) throw new Error('daily_limit 需为 1–10。');
  const now = new Date();
  const statePath = join(ROOT, 'data', 'state.json');
  const state = await readState(statePath);
  const gathered = await collect(config, now, { quick: args.includes('--quick') });
  await mkdir(join(ROOT, 'output'), { recursive: true });
  await writeFile(join(ROOT, 'output', 'source-status.json'), JSON.stringify({ ...gathered, papers: gathered.papers.length }, null, 2) + '\n');
  if (!gathered.sources.length) {
    if (mode === 'run') await sendFeishu({ msg_type: 'text', content: { text: '论文日报检索失败：所有数据源均未能完成请求。今天的结果不能视为没有新论文。请检查 GitHub Actions 日志后重试。' } });
    throw new Error('所有论文数据源均失败；没有修改已推送记录。');
  }
  const merged = mergePapers(gathered.papers);
  const selection = selectNew(merged, state, config, now);
  const metadata = { ...gathered, eligible: selection.eligible };
  const payload = buildPayload(selection.selected, config, now, metadata);
  await writeFile(join(ROOT, 'output', 'preview.txt'), payload.content.text + '\n');
  await writeFile(join(ROOT, 'output', 'selected.json'), JSON.stringify(selection, null, 2) + '\n');
  console.log(payload.content.text);
  if (mode === 'preview') {
    console.log('\n预览完成：未发送飞书，未修改去重记录。');
    return;
  }
  await sendFeishu(payload);
  // State and paper archive are persisted only after the API confirms delivery.
  await mkdir(join(ROOT, 'data', 'digests'), { recursive: true });
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  await writeFile(join(ROOT, 'data', 'digests', `${stamp}.md`), payload.content.text + '\n');
  await writeFile(statePath, JSON.stringify(markDelivered(state, selection.selected, now), null, 2) + '\n');
  console.log('飞书已确认接收，去重记录与论文归档已更新。');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(err => { console.error(`运行失败：${err.message}`); process.exitCode = 1; });
}
