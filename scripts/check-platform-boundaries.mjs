import {readFile,readdir} from 'node:fs/promises';
import {resolve,relative,join} from 'node:path';
import {isBuiltin} from 'node:module';
import ts from 'typescript';
const root=resolve(import.meta.dirname,'..'),files=(await readdir(join(root,'src'),{recursive:true})).filter(name=>name.endsWith('.ts')).map(name=>join(root,'src',name));
for(const file of files){
 const text=await readFile(file,'utf8');
 if(/eslint[^\n]*obsidianmd\/no-nodejs-modules/.test(text))throw Error(`Unsupported inline desktop-rule options in ${relative(root,file)}`);
 const source=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true);
 function check(node){
  const where=relative(root,file);
  if(ts.isCallExpression(node)){
   if(ts.isIdentifier(node.expression)&&node.expression.text==='require')throw Error(`Use ES imports in ${where}`);
   if(ts.isPropertyAccessExpression(node.expression)&&['getFiles','getMarkdownFiles','getAllLoadedFiles'].includes(node.expression.name.text))throw Error(`Vault enumeration is retired: ${where}`);
  }
  if(ts.isPropertyAccessExpression(node)&&['clipboard','clipboardData'].includes(node.name.text))throw Error(`Custom clipboard access is retired: ${where}`);
  ts.forEachChild(node,check);
 }
 check(source);
 for(const declaration of source.statements){
  if(!ts.isImportDeclaration(declaration)&&!ts.isExportDeclaration(declaration)||!declaration.moduleSpecifier||!ts.isStringLiteral(declaration.moduleSpecifier))continue;
  const name=declaration.moduleSpecifier.text;
  if(isBuiltin(name)){
   if(name==='buffer')throw Error(`${relative(root,file)} must select the browser buffer/ package explicitly`);
   throw Error(`${relative(root,file)} declares a static Node import; use guarded dynamic imports for runtime and import() type queries for types`);
  }
 }
}
console.log(`Platform boundaries: ${files.length} source files; no static Node imports or require-style imports.`);
