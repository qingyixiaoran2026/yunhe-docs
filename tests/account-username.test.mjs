import "./_ts-loader.mjs";
import assert from "node:assert/strict";
import { normalizeEmail, normalizeUsername } from "../app/server/auth.ts";

let passed = 0;
function check(name, run) {
  run();
  console.log("PASS " + (++passed) + ": " + name);
}
const throws400 = (fn, pattern) => assert.throws(fn, (error) => error && error.status === 400 && pattern.test(error.message));

check("账号名统一转为小写并允许输入开头的 @", () => {
  assert.equal(normalizeUsername("  @YunHe_MoFan  "), "yunhe_mofan");
  assert.equal(normalizeUsername("abc"), "abc");
  assert.equal(normalizeUsername("User_123456789012345"), "user_123456789012345");
});

check("账号名限制 3–20 位、字母开头且只含字母数字下划线", () => {
  throws400(() => normalizeUsername("ab"), /3–20/);
  throws400(() => normalizeUsername("a".repeat(21)), /3–20/);
  throws400(() => normalizeUsername("1abc"), /字母开头/);
  throws400(() => normalizeUsername("_abc"), /字母开头/);
  throws400(() => normalizeUsername("abc-def"), /小写字母/);
  throws400(() => normalizeUsername("中文账号"), /小写字母/);
  throws400(() => normalizeUsername("abc def"), /小写字母/);
  throws400(() => normalizeUsername(undefined), /请输入账号/);
});

check("同一邮箱可反复标准化用于查找多个账号", () => {
  const email = "Shared.Mail@Example.COM";
  assert.equal(normalizeEmail(email), "shared.mail@example.com");
  assert.equal(normalizeEmail(email.toUpperCase()), normalizeEmail(email));
  assert.equal(new Set([normalizeUsername("Alias_One"), normalizeUsername("Alias_Two")]).size, 2);
});
