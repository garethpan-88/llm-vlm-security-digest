import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  parseArxiv, fromOpenAlex, fromCrossref, mergePapers, rankPaper, selectNew,
  buildPayload, sendFeishu, markDelivered, arxivId,
} from '../digest.mjs';

const config = JSON.parse(await readFile(new URL('../config.json', import.meta.url), 'utf8'));
const now = new Date('2026-12-08T06:17:00Z');
const empty = () => ({ version: 1, papers: {}, last_success: null });
const paper = (title, extra = {}) => ({
  title, abstract: '', date: '2026-12-07', venue: 'arXiv', formal: false,
  doi: '', arxiv: '2612.00001', url: 'https://arxiv.org/abs/2612.00001', pdf: '',
  code: [], origins: ['arXiv'], ...extra,
});

test('VLM shared safety representations rank ahead of general jailbreak papers', () => {
  const focused = rankPaper(paper('Shared Safety Representations and Transferable Refusal Subspaces in Vision-Language Models'), config, now);
  const general = rankPaper(paper('A New Jailbreak Attack against Large Language Models'), config, now);
  assert.equal(focused.tier, '优先：VLM 安全表征');
  assert.ok(focused.score > general.score + 25);
  assert.ok(focused.reasons.includes('共享或跨模型/模态迁移线索'));
});

test('security/model gates reject unrelated VLM accuracy and conventional CV attacks', () => {
  assert.equal(rankPaper(paper('Improving Vision Language Model Accuracy on Medical Benchmarks'), config, now), null);
  assert.equal(rankPaper(paper('Adversarial Attacks against ResNet Image Classifiers', { venue: 'CVPR' }), config, now), null);
  assert.equal(rankPaper(paper('Shared Representations for Self Driving Cars', { venue: 'TIFS' }), config, now), null);
});

test('recognizes MLLM prompt injection and LLM refusal directions', () => {
  assert.ok(rankPaper(paper('Prompt Injection Attacks on MLLMs'), config, now));
  const p = rankPaper(paper('Refusal Directions in Large Language Models'), config, now);
  assert.equal(p.tier, '相关：LLM 安全表征');
});

test('does not confuse multimodal chemistry/cancer or general clinical LLM safety with security research', () => {
  assert.equal(rankPaper(paper('Closed-to-open-shell molecular sensing for chemical warfare agents', {
    abstract: 'Multimodal detection uses shared representations and CLIP assays for public safety.',
  }), config, now), null);
  assert.equal(rankPaper(paper('Multimodal modulation of immune receptors for cancer therapy', {
    abstract: 'Activation of T cells improves safety and shared receptor representations.',
  }), config, now), null);
  assert.equal(rankPaper(paper('HealthGPT-personal for multimodal clinical decision support', {
    abstract: 'Large language models use shared patient representations to improve clinical safety and diagnostic utility.',
  }), config, now), null);
  assert.ok(rankPaper(paper('Jailbreak Attacks on Medical Vision-Language Models'), config, now));
});

test('arXiv official Atom feed uses OAI IDs and announce prefixes', () => {
  const [p] = parseArxiv('<feed><entry><id>oai:arXiv.org:2612.01234v2</id><title>VLM Jailbreak</title><published>2026-12-08T00:00:00-05:00</published><summary>arXiv:2612.01234v2 Announce Type: new Abstract: A jailbreak study.</summary></entry></feed>');
  assert.equal(p.arxiv, '2612.01234');
  assert.equal(p.abstract, 'A jailbreak study.');
});

test('rejects stale dates and future issue placeholders', () => {
  assert.equal(rankPaper(paper('Jailbreaking LLMs', { date: '2024-01-01' }), config, now), null);
  assert.equal(rankPaper(paper('Jailbreaking LLMs', { date: '2027-01-01' }), config, now), null);
});

test('arXiv parses XML entities, ignores versions, and does not certify author journal references', () => {
  const [p] = parseArxiv(`<feed xmlns="http://www.w3.org/2005/Atom"><entry>
    <id>http://arxiv.org/abs/2612.12345v3</id><title>VLM Safety &amp; Shared Representations</title>
    <published>2026-12-07T00:00:00Z</published><summary><![CDATA[Code https://github.com/example/research. A < B.]]></summary>
    <arxiv:journal_ref>CVPR 2026</arxiv:journal_ref><arxiv:doi>10.1234/TEST</arxiv:doi>
    </entry></feed>`);
  assert.equal(p.arxiv, '2612.12345');
  assert.equal(p.doi, '10.1234/test');
  assert.equal(p.title, 'VLM Safety & Shared Representations');
  assert.ok(p.abstract.includes('A < B'));
  assert.equal(p.formal, false);
  assert.deepEqual(p.code, ['https://github.com/example/research']);
  assert.equal(arxivId('https://arxiv.org/pdf/2301.00001v2.pdf'), '2301.00001');
});

test('arXiv API error entries fail instead of becoming zero-paper success', () => {
  assert.throws(() => parseArxiv('<feed><entry><id>https://arxiv.org/api/errors</id><title>Error</title></entry></feed>'));
  assert.throws(() => parseArxiv('<html>Service unavailable</html>'));
});

test('OpenAlex restores abstract order and merges repository/publication locations', () => {
  const p = fromOpenAlex({
    title: 'VLM Safety', publication_date: '2026-12-07', doi: 'https://doi.org/10.1/ABC',
    abstract_inverted_index: { safety: [1], Shared: [0], representations: [2] },
    primary_location: { source: { display_name: 'arXiv', type: 'repository' }, landing_page_url: 'https://arxiv.org/abs/2612.12345v2' },
    locations: [{ source: { display_name: 'IEEE Transactions on Information Forensics and Security', type: 'journal' }, landing_page_url: 'https://doi.org/10.1/ABC' }],
  });
  assert.equal(p.abstract, 'Shared safety representations');
  assert.equal(p.formal, true);
  assert.equal(p.arxiv, '2612.12345');
  assert.ok(p.venue.includes('Information Forensics'));
});

test('Crossref uses earliest publication date rather than future issue date', () => {
  const p = fromCrossref({ title: ['LLM Jailbreak'], DOI: '10.1/A', type: 'journal-article',
    'published-online': { 'date-parts': [[2026, 12, 1]] },
    'published-print': { 'date-parts': [[2027, 2]] },
    abstract: '<jats:p>Safety &amp; refusal</jats:p>',
  });
  assert.equal(p.date, '2026-12-01');
  assert.equal(p.abstract, 'Safety & refusal');
});

test('deduplication bridges title and DOI aliases across three sources', () => {
  const merged = mergePapers([
    paper('Shared VLM Safety', { doi: '' }),
    paper('Shared VLM Safety', { arxiv: '', doi: '10.1/shared', formal: true, origins: ['Crossref'] }),
    paper('Shared VLM Safety: Published Version', { arxiv: '', doi: '10.1/shared', origins: ['OpenAlex'] }),
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].formal, true);
  assert.ok(merged[0].aliases.includes('arxiv:2612.00001'));
  assert.equal(merged[0].origins.length, 3);
});

test('delivered preprint is suppressed, then produces one publication update', () => {
  const [preprint] = mergePapers([paper('Shared Safety Subspaces in VLMs')]);
  const state = markDelivered(empty(), [preprint], now);
  assert.equal(selectNew([preprint], state, config, now).selected.length, 0);
  const [published] = mergePapers([paper('Shared Safety Subspaces in VLMs', { formal: true, doi: '10.1/new', venue: 'TIFS' })]);
  const selection = selectNew([published], state, config, now);
  assert.equal(selection.selected.length, 1);
  assert.equal(selection.selected[0].publicationUpdate, true);
  const finalState = markDelivered(state, selection.selected, now);
  assert.equal(selectNew([published], finalState, config, now).selected.length, 0);
  assert.equal(state.papers['arxiv:2612.00001'].formal, false);
});

test('selection is read-only and limits survey papers without consuming unused candidates', () => {
  const state = empty();
  const merged = mergePapers([
    paper('Shared VLM Safety Representations: A Survey'),
    paper('A Survey of LLM Jailbreaking', { arxiv: '2612.00002' }),
    paper('Prompt Injection in LLMs', { arxiv: '2612.00003' }),
  ]);
  const before = JSON.stringify(state);
  const result = selectNew(merged, state, config, now);
  assert.equal(result.selected.filter(p => p.survey).length, 1);
  assert.equal(result.selected.length, 2);
  assert.equal(JSON.stringify(state), before);
});

test('large multilingual digest fits Feishu size limit while retaining every paper', () => {
  const selected = Array.from({ length: 10 }, (_, i) => ({
    ...paper(`LLM Safety paper ${i} ${'表征'.repeat(100)}`, { abstract: '安全共享表征'.repeat(1000) }),
    tier: '优先：VLM 安全表征', reasons: ['多模态', '共享表征'], preferredVenue: '',
  }));
  const payload = buildPayload(selected, config, now, { sources: [{ name: 'arXiv', count: 10 }], warnings: [], eligible: 10 });
  assert.ok(Buffer.byteLength(JSON.stringify(payload)) < 18_500);
  for (let i = 0; i < 10; i++) assert.ok(payload.content.text.includes(`LLM Safety paper ${i}`));
  assert.ok(payload.content.text.includes('论文'));
});

test('Feishu validates destination before sending any secret', async () => {
  let called = false;
  await assert.rejects(sendFeishu({}, { FEISHU_WEBHOOK: 'https://example.com/bot' }, () => { called = true; }));
  assert.equal(called, false);
});

test('Feishu HTTP 200 with an application error is a failure; confirmed success supports signing', async () => {
  const env = { FEISHU_WEBHOOK: 'https://open.feishu.cn/open-apis/bot/v2/hook/test-id', FEISHU_SIGNING_SECRET: 'test-secret' };
  await assert.rejects(sendFeishu({}, env, async () => ({ ok: true, status: 200, json: async () => ({ code: 19024 }) })));
  let sent;
  await sendFeishu({ msg_type: 'text', content: { text: '论文测试' } }, env, async (_, req) => {
    sent = JSON.parse(req.body);
    return { ok: true, status: 200, json: async () => ({ code: 0 }) };
  });
  assert.match(sent.sign, /^[A-Za-z0-9+/]+=*$/);
  assert.ok(sent.timestamp);
});
