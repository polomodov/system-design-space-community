import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {classifyLink,isFailingLink,probe} from '../audits/probe.mjs';
test('link probe retries GET when HEAD is rejected',async()=>{
 const methods=[];
 const server=createServer((req,res)=>{methods.push(req.method);res.writeHead(req.method==='HEAD'?405:200);res.end('ok');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try {const result=await probe(`http://127.0.0.1:${server.address().port}/article`);assert.equal(result.status,200);assert.deepEqual(methods,['HEAD','GET']);}
 finally{await new Promise(resolve=>server.close(resolve));}
});

test('missing resources, restricted responses, and unverified links are distinct', () => {
  assert.equal(classifyLink(302), 'alive');
  assert.equal(classifyLink(404), 'dead');
  assert.equal(classifyLink(410), 'dead');
  assert.equal(classifyLink(403, {domain: 'example.org'}), 'restricted');
  for (const status of [0, 401, 403, 429, 503]) assert.equal(classifyLink(status), 'unverified');
});

test('dead and unverified links fail the run; alive, restricted and collected links do not', () => {
  for (const classification of ['dead', 'unverified']) assert.equal(isFailingLink(classification), true);
  for (const classification of ['alive', 'restricted', 'collected']) assert.equal(isFailingLink(classification), false);
});
