import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';

const failure=(check:()=>void):Error=>{try{check();}catch(error){return error as Error;}throw Error('The check passed.');};

test('a failed comparison of DOM nodes gives a short message without the document',()=>{
  const {document}=parseHTML(`<html><body>${'<div><p>text</p></div>'.repeat(500)}</body></html>`);
  const [first,second]=Array.from(document.querySelectorAll('div'));
  for(const [name,check] of Object.entries({
    equal:()=>assert.equal(first,second,'the first stays'),
    'equal to null':()=>assert.equal(first,null,'the first stays'),
    notEqual:()=>assert.notEqual(first,first,'the first stays'),
    'deepEqual of a holder':()=>assert.deepEqual({leaf:{view:first}},{leaf:{view:null}},'the first stays'),
  })){
    const error=failure(check);
    assert.ok(error instanceof assert.AssertionError,name);
    assert.match(error.message,/^the first stays\nactual: /,name);
    assert.ok(error.message.length<1000,`${name}: ${error.message.length} characters`);
    assert.ok(!('actual' in error)||error.actual===undefined,name);
  }
});

test('equal DOM nodes pass, and other values keep the full message of Node',()=>{
  const {document}=parseHTML('<html><body><div></div></body></html>');
  assert.equal(document.body,document.body);
  assert.notEqual(document.body,document.querySelector('div'));
  assert.deepEqual({node:document.body},{node:document.body});
  assert.match(failure(()=>assert.equal(1,2)).message,/1 !== 2/);
  assert.match(failure(()=>assert.deepEqual({a:[1,2]},{a:[1,3]})).message,/\+ {5}2\n- {5}3/);
  assert.equal(failure(()=>assert.equal(document.body,null,Error('own') as never)).message,'own');
});
