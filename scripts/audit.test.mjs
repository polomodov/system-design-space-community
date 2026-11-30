import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AuditLoadError,finishStatus,openPublicPage,publicRoute,siteUrl,validateManifest,withAuditPage} from '../audits/common.mjs';
const manifest=()=>({schemaVersion:1,publicationId:'a'.repeat(64),basePath:'/',layoutRoutes:[{path:'/',kind:'top-level',locale:'ru',rootTestId:'home-page',auditTargetTestIds:['home-page']}],svgRoutes:['/chapter/test'],linkRoutes:['/']});
test('reject malformed manifest and external route escapes',()=>{
  for(const value of [null,{}, {...manifest(),schemaVersion:2},{...manifest(),layoutRoutes:[]},{...manifest(),basePath:'//evil/'},{...manifest(),svgRoutes:['//evil.invalid/']}])assert.throws(()=>validateManifest(value));
  assert.equal(validateManifest(manifest()).schemaVersion,1);
  for(const path of ['//evil.invalid','/\\evil.invalid','https://evil.invalid','/../escape'])assert.throws(()=>publicRoute(path));
});
test('preserve base path and query while canonicalizing directory URL',()=>{
  assert.equal(publicRoute('/en/search?q=cache',siteUrl('https://example.org/book/')).href,'https://example.org/book/en/search/?q=cache');
});
test('changed or unreadable publication overrides both success and failure',()=>{
  const before=manifest();
  assert.equal(finishStatus(before,before,false),'passed');
  assert.equal(finishStatus(before,before,true),'failed');
  assert.equal(finishStatus(before,{...before,publicationId:'b'.repeat(64)},false),'incomplete');
  assert.equal(finishStatus(before,null,true),'incomplete');
});

// New public browser entry points must not omit context isolation.
for (const file of ['run-layout.mjs','run-links.mjs']) {
  test(`public auditor ${file} uses isolated context creation`, async () => {
    const {readFile} = await import('node:fs/promises');
    const source=await readFile(new URL(`../audits/${file}`,import.meta.url),'utf8');
    assert.ok(source.includes('withAuditPage(browser,'));
    assert.ok(!source.includes('browser.newContext('));
  });
}

function fakeBrowser(outcomes) {
  const counts = { created: 0, closed: 0, goto: 0 };
  const browser = {
    async newContext() {
      counts.created++;
      return {
        async route() {}, async routeWebSocket() {},
        async newPage() {
          return {
            setDefaultTimeout() {},
            async goto() {
              counts.goto++;
              const status = outcomes.shift();
              return { ok: () => status === 200, status: () => status };
            },
            async waitForFunction() {},
            async evaluate() {},
          };
        },
        async close() { counts.closed++; },
      };
    },
  };
  return { browser, counts };
}

test('retries a 503 once in a fresh isolated context and records the first failure', async () => {
  const { browser, counts } = fakeBrowser([503, 200]);
  const attempts = [];
  const result = await withAuditPage(browser, {}, async page => {
    await openPublicPage(page, '/chapter/neo4j-overview');
    return 'measured';
  }, { attempts, wait: async () => {} });
  assert.equal(result, 'measured');
  assert.deepEqual(counts, { created: 2, closed: 2, goto: 2 });
  assert.equal(attempts[0].stage, 'http');
  assert.match(attempts[0].message, /503/);
});

test('permanent 404 and measured defects are not retried; transient failures are bounded', async () => {
  for (const [statuses, expected] of [[[404, 200], 1], [[429, 503, 200], 2]]) {
    const {browser, counts} = fakeBrowser(statuses);
    await assert.rejects(withAuditPage(browser, {}, page => openPublicPage(page, '/missing'), {
      wait: async () => {},
    }), AuditLoadError);
    assert.equal(counts.created, expected);
    assert.equal(counts.closed, expected);
  }
  const {browser, counts} = fakeBrowser([200]);
  await assert.rejects(withAuditPage(browser, {}, async page => {
    await openPublicPage(page, '/');
    throw new Error('measured overflow');
  }), /measured overflow/);
  assert.equal(counts.created, 1);
});

test('reports a readiness timeout separately from navigation and HTTP', async () => {
  const timeout = Object.assign(new Error('client did not become ready'), { name: 'TimeoutError' });
  const page = {
    async goto() { return { ok: () => true, status: () => 200 }; },
    async waitForFunction() { throw timeout; },
  };
  await assert.rejects(openPublicPage(page, '/'), error => error.stage === 'readiness' && error.retryable);
});
