import assert from 'node:assert/strict';
import {inspect,isDeepStrictEqual} from 'node:util';

// A failed comparison prints both values in full. One DOM node links to its whole
// document, so that text takes gigabytes of memory. Such a failure gets a short text.
const isNode=value=>typeof value?.nodeType==='number'&&'ownerDocument' in value;
function holdsNode(root){
  const seen=new Set([root]);
  for(const value of seen){
    if(value===null||typeof value!=='object'&&typeof value!=='function')continue;
    if(isNode(value))return true;
    if(seen.size>5000)return true;
    for(const key of Object.keys(value)){
      const property=Object.getOwnPropertyDescriptor(value,key);
      if(property&&'value' in property)seen.add(property.value);
    }
  }
  return false;
}
const brief=value=>inspect(value,{depth:0,maxStringLength:200,customInspect:false}).slice(0,400);
function guard(name,passes){
  const original=assert[name];
  assert[name]=function(actual,expected,message){
    if(passes(actual,expected)||!holdsNode(actual)&&!holdsNode(expected))return original(actual,expected,message);
    if(message instanceof Error)throw message;
    const text=`${message??`Values fail ${name}`}\nactual: ${brief(actual)}\nexpected: ${brief(expected)}`;
    throw new assert.AssertionError({message:text,operator:name,stackStartFn:assert[name]});
  };
}
for(const name of ['equal','strictEqual'])guard(name,Object.is);
for(const name of ['notEqual','notStrictEqual'])guard(name,(actual,expected)=>!Object.is(actual,expected));
for(const name of ['deepEqual','deepStrictEqual'])guard(name,isDeepStrictEqual);
