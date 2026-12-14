'use strict';
function parseLocalTest(value) {
  if (!value) return null;
  const c=JSON.parse(value);
  if (!c || !['host','join'].includes(c.mode) || !Number.isInteger(c.port) || c.port<1024 || c.port>65535 ||
      typeof c.token!=='string' || c.token.length<4 || c.token.length>128 ||
      !Number.isSafeInteger(c.seed) || c.seed<1 || c.seed>2147483647)
    throw new Error('Invalid local test launch configuration');
  return {mode:c.mode,host:'127.0.0.1',port:c.port,token:c.token,seed:c.seed,worldSize:100};
}
module.exports={parseLocalTest};
