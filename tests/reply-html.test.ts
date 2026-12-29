import {responseActivityRow} from '../src/responses/response-activity';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {escapeReplyHtml,markdownCodeCacheStatus} from '../src/responses/reply-html';
import {renderInlineTurn} from '../src/conversations/inline-thread';
import {containerBody,containerEnd,containerStart,responseFrame} from '../src/responses/response-container';

test('HTML becomes literal while code, autolinks and link destinations retain exact bytes',()=>{
  const input='**<folder name>** <br> <span class="x">text</span>\n\n<!-- comment -->\n\n`<tag>` and ``<tag ` attr>``\n\n```html\n<div>example</div>\n```\n\n<https://example.com> <person@example.com> [site](<https://example.com>) ![image](<https://example.com/img>)\n\n[<tag>](<https://example.com>)';
  const output=escapeReplyHtml(input);
  assert.equal(output,input.replace('**<folder name>** <br> <span class="x">text</span>','**\\<folder name>** \\<br> \\<span class="x">text\\</span>').replace('<!-- comment -->','\\<!-- comment -->').replace('[<tag>]','[\\<tag>]'));
  assert.equal(escapeReplyHtml(output),output);
});

test('a reply that names a response marker cannot close or open its own container',()=>{
  const id='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',start=containerStart(id),text='The note has '+start+'\n\n'+containerEnd+'\n\nand `'+containerEnd+'`.';
  assert.equal(escapeReplyHtml(text),'The note has \\'+start+'\n\n\\'+containerEnd+'\n\nand `'+containerEnd+'`.');
  assert.equal(escapeReplyHtml(escapeReplyHtml(text)),escapeReplyHtml(text));assert.equal(escapeReplyHtml('Ordinary ::: note'),'Ordinary ::: note');
  for(const streaming of [true,false]){
    const state={messages:[{id:'m',role:'assistant' as const,turnId:'turn',streaming,text}],activities:[]};
    const body=renderInlineTurn(state,'turn','thread','running');
    assert.equal(responseFrame(containerBody(id,body),id)?.body,body);
  }
});

test('partial streamed tags, declarations and escaped delimiters are handled without changing source state',()=>{
  for(const tag of ['<f','<folder','<folder name','<folder name>','</span','<!DOCTYPE html>','<?xml version="1.0"?>'])assert.equal(escapeReplyHtml(tag),'\\'+tag);
  assert.equal(escapeReplyHtml('\\<tag>'), '\\<tag>');
  assert.equal(escapeReplyHtml('\\\\<tag>'), '\\\\\\<tag>');
  assert.equal(escapeReplyHtml('a < b and x <3'),'a < b and x <3');
});

test('renderer preserves paragraphs, bold and lists in running, final and continued replies',()=>{
  const text='**New project: <folder name>** before creation.\n\nNext **paragraph**.\n\n- **First**\n- Second';
  const message={id:'answer',role:'assistant',turnId:'turn',text,streaming:false};
  const state={messages:[message],activities:[],latestTurn:{turnId:'turn',state:'completed',assistantMessageId:'answer'}};
  const expected='**New project: \\<folder name>** before creation.\n\nNext **paragraph**.\n\n- **First**\n- Second\n';
  assert.equal(renderInlineTurn(state,'turn','thread','complete'),expected);
  assert.ok(renderInlineTurn(state,'turn','thread','running').endsWith(expected+'\n\n'+responseActivityRow()+'\n'));
  assert.equal(renderInlineTurn(state,'turn','thread','complete','keep',undefined,{messages:[message],steering:[]}),expected);
  assert.equal(message.text,text);
});

test('HTML blocks cannot swallow protection for subsequent fenced and inline code',()=>{
  const text='<div>\n```html\n<span>Code</span>\n```\nUse `<tag>` literally.\n</div>';
  assert.equal(escapeReplyHtml(text),text.replace('<div>','\\<div>').replace('</div>','\\</div>'));
});

test('plain angle brackets without HTML/directive candidates fast-return without parsing and cache repeated replies',()=>{
  const plain='Values satisfy a < b && count < 100 && x <= y (no tags or directives here).';
  const before=markdownCodeCacheStatus().sourceParses;
  assert.equal(escapeReplyHtml(plain),plain);
  assert.equal(escapeReplyHtml(plain),plain);
  assert.equal(markdownCodeCacheStatus().sourceParses,before,'no Markdown parse when no tag/directive candidate exists');

  const withGenerics='Check Array<Node> and Promise<Value> and <span>hi</span> and `fn<T>(x: T)` with a < b. '.repeat(20);
  const first=escapeReplyHtml(withGenerics);
  assert.match(first,/Array\\<Node> and Promise\\<Value> and \\<span>hi\\<\/span>/);
  assert.ok(first.includes('`fn<T>(x: T)`'));
  const afterFirst=markdownCodeCacheStatus().sourceParses;
  for(let i=0;i<10;i++)assert.equal(escapeReplyHtml(withGenerics),first);
  assert.equal(markdownCodeCacheStatus().sourceParses,afterFirst,'cached escapeReplyHtml must not reparse');
});

test('remark-needing syntax and incremental paragraph streaming match cold escaping byte-for-byte',()=>{
  // HTML tag containing a backtick must still invoke remarkParse so later inline code stays protected.
  const backtickAttr='<span title="`">hello `<b>`</span>';
  assert.equal(escapeReplyHtml(backtickAttr),'\\<span title="`">hello `<b>`\\</span>');
  // Definitions, autolinks and links with destinations stay intact.
  const defs='[ref]: <https://example.com/a>\n\nSee [ref] and <mailto:a@b.com> and <user@example.com> and <tag>.';
  assert.equal(escapeReplyHtml(defs),defs.replace('<tag>','\\<tag>'));

  // Streaming paragraphs growing after `\n\n` (including trailing spaces, closed fences, unclosed fences, and lists).
  const cases=[
    ['First paragraph with Map<K, V> and `a < b`. ','Second paragraph with Array<Node> and `fn<T>()`.'],
    ['```ts\nconst x: Map<string, T> = new Map();\n```','Next paragraph with <tag> outside code.'],
    ['```ts\nconst open = 1;','Still inside open fence <tag>\n```\n\nOutside <real>'],
    ['- List item with <tag>','    indented <code_or_list> line'],
    ['Plain <first> paragraph','Now adds [link](<https://example.com>) and <second>.'],
  ];
  for(const [p1,p2] of cases){
    // Warm cache with p1 (trimmed, as streamingResponse does) and then escape p1 + '\n\n' + p2.
    const nonce=`nonce-${Math.random().toString(36).slice(2)} `;
    const part1=nonce+p1;
    escapeReplyHtml(part1.trimEnd());
    const combined=part1+'\n\n'+p2;
    const warm=escapeReplyHtml(combined);
    // Cold reference with a distinct nonce that never warmed prefix cache.
    const coldNonce=`cold-${Math.random().toString(36).slice(2)} `;
    const cold=escapeReplyHtml(coldNonce+p1+'\n\n'+p2);
    assert.equal(warm.slice(nonce.length),cold.slice(coldNonce.length),JSON.stringify([p1,p2]));
  }
});
