import test from "node:test";
import assert from "node:assert/strict";
import {authorized} from "./auth.mjs";

test("authentication rejects missing, malformed and incorrect credentials",async()=>{
  const secret="a".repeat(40);
  assert.equal(await authorized(null,secret),false);
  assert.equal(await authorized("Basic %%%",secret),false);
  assert.equal(await authorized("Basic "+btoa("radar:wrong"),secret),false);
  assert.equal(await authorized("Basic "+btoa("radar:"+secret),secret),true);
  assert.equal(await authorized("Basic "+btoa("radar:"+secret),"short"),false);
});
