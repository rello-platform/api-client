import {test} from 'node:test';import assert from 'node:assert/strict';
import {createServiceClient,FarmAreaApiError,FarmAreaLimitError} from '../dist/index.js';
function client(){return createServiceClient({baseUrl:'https://audit.invalid',apiKey:['rello','audit-placeholder'].join('_'),appSlug:'rello',retryAttempts:1});}
const args={zip:'84043',streetKeys:['audit street']};
test('unreadable 200 summary must be FarmAreaApiError, not data',async()=>{const old=fetch;globalThis.fetch=async()=>new Response(JSON.stringify({success:true,coverage:{},homes:0,reasons:[]}),{status:200});try{await assert.rejects(client().farmAreaSummary(args),FarmAreaApiError);}finally{globalThis.fetch=old;}});
test('sparse street array must be refused before fetch',async()=>{let calls=0;const old=fetch;globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify({success:true,zip:'84043',coverage:'not_loaded',homes:0}));};try{await assert.rejects(client().farmAreaSummary({...args,streetKeys:new Array(1)}),FarmAreaLimitError);assert.equal(calls,0);}finally{globalThis.fetch=old;}});
test('200 non-JSON must be FarmAreaApiError',async()=>{const old=fetch;globalThis.fetch=async()=>new Response('<html>unreadable</html>',{status:200});try{await assert.rejects(client().farmAreaSummary(args),FarmAreaApiError);}finally{globalThis.fetch=old;}});
