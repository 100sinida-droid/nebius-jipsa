import test from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateAddress, assertPublicHttpUrl, htmlToText, decodeEntities, extractTitle, truncate } from '../lib/safety.js';
import { fetchReadablePage } from '../lib/fetch-page.js';
import { htmlResponse } from './helpers.mjs';

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
const privateLookup = async () => [{ address: '10.0.0.7', family: 4 }];

test('isPrivateAddress classifies private, loopback, link-local and public addresses', () => {
  const privateIps = ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.254', '192.168.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', 'not-an-ip', ''];
  for (const ip of privateIps) assert.equal(isPrivateAddress(ip), true, `${ip} should be blocked`);

  const publicIps = ['8.8.8.8', '93.184.216.34', '172.32.0.1', '1.1.1.1', '2606:4700:4700::1111'];
  for (const ip of publicIps) assert.equal(isPrivateAddress(ip), false, `${ip} should be allowed`);
});

test('assertPublicHttpUrl rejects non-http schemes and local hosts', async () => {
  await assert.rejects(() => assertPublicHttpUrl('file:///etc/passwd', { lookup: publicLookup }));
  await assert.rejects(() => assertPublicHttpUrl('ftp://example.com/x', { lookup: publicLookup }));
  await assert.rejects(() => assertPublicHttpUrl('javascript:alert(1)', { lookup: publicLookup }));
  await assert.rejects(() => assertPublicHttpUrl('http://localhost:3000/', { lookup: publicLookup }));
  await assert.rejects(() => assertPublicHttpUrl('http://foo.local/', { lookup: publicLookup }));
  await assert.rejects(() => assertPublicHttpUrl('http://127.0.0.1/', { lookup: publicLookup }));
  await assert.rejects(() => assertPublicHttpUrl('http://169.254.169.254/latest/meta-data/', { lookup: publicLookup }));
  await assert.rejects(() => assertPublicHttpUrl('not a url', { lookup: publicLookup }));
});

test('assertPublicHttpUrl blocks hostnames that resolve to private IPs', async () => {
  await assert.rejects(() => assertPublicHttpUrl('https://internal.example.com/', { lookup: privateLookup }));
  await assert.rejects(
    () => assertPublicHttpUrl('https://mixed.example.com/', { lookup: async () => [{ address: '93.184.216.34' }, { address: '192.168.1.5' }] }),
  );
  const url = await assertPublicHttpUrl('https://example.go.kr/recycle', { lookup: publicLookup });
  assert.equal(url.hostname, 'example.go.kr');
});

test('htmlToText strips scripts/styles and keeps readable lines', () => {
  const html = `<!doctype html><html><head><title>분리수거 &amp; 배출 안내</title><style>.x{color:red}</style></head>
    <body><h1>생활폐기물</h1><script>alert('xss')</script><p>배출일은 <strong>12월 20일</strong>입니다.</p>
    <ul><li>종량제 봉투</li><li>페트병 분리</li></ul></body></html>`;
  assert.equal(extractTitle(html), '분리수거 & 배출 안내');
  const text = htmlToText(html);
  assert.ok(text.includes('생활폐기물'));
  assert.ok(text.includes('12월 20일'));
  assert.ok(text.includes('종량제 봉투'));
  assert.ok(!text.includes('alert'));
  assert.ok(!text.includes('color:red'));
  assert.ok(!text.includes('<'));
});

test('decodeEntities handles named and numeric entities', () => {
  assert.equal(decodeEntities('&amp; &lt; &gt; &quot; &#39; &#x27; &#48120;&#49464;&#47676;&nbsp;'), '& < > " \' \' 미세먼 ');
  assert.equal(decodeEntities('&unknown; stays'), '&unknown; stays');
});

test('truncate collapses whitespace and adds an ellipsis', () => {
  assert.equal(truncate('  a   b\tc  ', 10), 'a b c');
  assert.equal(truncate('abcdefghij', 5), 'abcd…');
});

test('fetchReadablePage reads an allowed page and returns cleaned text', async () => {
  let calledUrl = '';
  const fetchImpl = async (url) => {
    calledUrl = url;
    return htmlResponse(200, '<html><head><title>공지</title></head><body><p>주민센터 공지 본문입니다.</p></body></html>');
  };
  const page = await fetchReadablePage('https://example.go.kr/notice', { fetchImpl, lookup: publicLookup });
  assert.equal(calledUrl, 'https://example.go.kr/notice');
  assert.equal(page.title, '공지');
  assert.match(page.text, /주민센터 공지 본문입니다/);
  assert.equal(page.via, 'direct');
  assert.equal(page.truncated, false);
});

test('fetchReadablePage follows a public redirect but blocks a redirect into private space', async () => {
  const fetchImplRedirectPublic = async (url) => {
    if (url.startsWith('https://example.go.kr/')) {
      return { ok: false, status: 302, headers: { get: (n) => (n.toLowerCase() === 'location' ? 'https://www.example.go.kr/final' : null) }, text: async () => '' };
    }
    return htmlResponse(200, '<html><body><p>도착 페이지</p></body></html>');
  };
  const page = await fetchReadablePage('https://example.go.kr/start', { fetchImpl: fetchImplRedirectPublic, lookup: publicLookup });
  assert.equal(page.url, 'https://www.example.go.kr/final');
  assert.match(page.text, /도착 페이지/);

  const fetchImplRedirectPrivate = async () => ({
    ok: false,
    status: 302,
    headers: { get: (n) => (n.toLowerCase() === 'location' ? 'http://127.0.0.1/admin' : null) },
    text: async () => '',
  });
  await assert.rejects(() => fetchReadablePage('https://example.go.kr/start', { fetchImpl: fetchImplRedirectPrivate, lookup: publicLookup }));
});

test('fetchReadablePage falls back to Tavily Extract when direct fetch fails', async () => {
  const fetchImpl = async () => htmlResponse(403, 'blocked');
  const tavily = {
    async extract(url) {
      return { url, title: '추출 제목', text: '추출된 본문 텍스트입니다.' };
    },
  };
  const page = await fetchReadablePage('https://example.go.kr/blocked', { fetchImpl, lookup: publicLookup, tavily });
  assert.equal(page.via, 'tavily-extract');
  assert.match(page.text, /추출된 본문/);
});
