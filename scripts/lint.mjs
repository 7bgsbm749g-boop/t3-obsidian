import {execFileSync} from 'node:child_process';
import {ESLint} from 'eslint';
const fix=process.argv.includes('--fix');
const eslint=new ESLint({fix,cache:false}),results=await eslint.lintFiles(['src/**/*.ts','manifest.json','package.json','LICENSE']);
if(fix)await ESLint.outputFixes(results);
console.log(await (await eslint.loadFormatter('stylish')).format(results));
const errors=results.reduce((total,result)=>total+result.errorCount,0),warnings=results.reduce((total,result)=>total+result.warningCount,0);
console.log(`${errors} errors, ${warnings} warnings`);
process.exitCode=errors||warnings?1:0;
if(!process.exitCode){for(const script of ['scripts/check-platform-boundaries.mjs','scripts/check-review-styles.mjs'])execFileSync(process.execPath,[script],{stdio:'inherit'});}
