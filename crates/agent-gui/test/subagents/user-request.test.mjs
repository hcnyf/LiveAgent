import assert from "node:assert/strict";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const {
  latestUserRequestFromState,
  rolesNamedInUserRequest,
  userRequestMentionsRole,
} = loader.loadModule("src/lib/subagents/userRequest.ts");

const role = (overrides) => ({
  id: overrides.id,
  name: overrides.name,
  description: "",
  strengths: [],
  prompt: "",
  followSessionModel: true,
  providerId: "",
  model: "",
  mode: "readonly",
  enabled: overrides.enabled ?? true,
});

const hac = role({ id: "hac-id-0001", name: "HAC" });
const teacher = role({ id: "teacher-id-0002", name: "小大老师" });
const disabled = role({ id: "disabled-id-0003", name: "退休角色", enabled: false });

test("latestUserRequestFromState skips synthetic result messages and extracts text blocks", () => {
  const state = {
    segments: [
      { messages: [{ role: "user", content: "第一句" }, { role: "assistant", content: "回复" }] },
      {
        messages: [
          { role: "user", content: [{ type: "text", text: "HAC帮我查天气" }] },
          { role: "user", content: "[[liveagent:subagent-results]]\n结果回传" },
          { role: "assistant", content: "好的" },
        ],
      },
    ],
  };
  assert.equal(latestUserRequestFromState(state), "HAC帮我查天气");
  assert.equal(latestUserRequestFromState(null), "");
});

test("rolesNamedInUserRequest matches enabled roles by name or id only", () => {
  assert.equal(userRequestMentionsRole("HAC帮我查天气", hac), true);
  assert.equal(userRequestMentionsRole("hac帮我查天气", hac), true);
  assert.equal(userRequestMentionsRole("让hac-id-0001处理", hac), true);
  assert.equal(userRequestMentionsRole("今天天气不错", hac), false);
  assert.deepEqual(
    rolesNamedInUserRequest("HAC和小大老师一起处理", [hac, teacher]).map((item) => item.id),
    ["hac-id-0001", "teacher-id-0002"],
  );
  // 禁用的角色即使被点名也不算。
  assert.deepEqual(rolesNamedInUserRequest("退休角色来一下", [disabled]), []);
  // 多个角色同时被点名时不触发「唯一角色强制绑定」。
  assert.deepEqual(
    rolesNamedInUserRequest("HAC和小大老师一起处理", [hac, teacher]).length,
    2,
  );
});
