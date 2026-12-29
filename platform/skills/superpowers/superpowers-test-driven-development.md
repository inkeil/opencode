---
name: prism-superpowers-test-driven-development
version: "1.0.0"
title: "Superpowers · 测试驱动开发"
description: "实现功能、修复缺陷、修改行为或重构前，用失败测试锁定预期，按 TDD 的红灯、绿灯、重构循环推进。"
---
# 测试驱动开发

先让测试以预期的原因失败，再用最少的实现让它通过。每个循环只改变一个可观察行为，绿灯后再整理代码。

## 红灯、绿灯、重构

1. **选择行为。** 从需求或缺陷中提取一个可复现的输入和用户可见的结果。先说清哪种具体错误会使这条测试失败。重构既有行为时先建立通过的基线，覆盖需要保持的契约。
2. **红灯。** 用仓库现有的测试框架写一条最小测试。测试名写明条件和结果。用真实入口，手工确定期待值。运行这条测试，读完失败信息。
3. **确认红灯的原因。** 断言应该因缺失的行为失败。拼写、依赖、路径、初始化错误要先排除。刚写的测试已经通过时，核实原行为是否已满足需求，以及用例有没有真正触发目标路径。
4. **绿灯。** 只写通过当前测试所需的实现。运行同一条测试，再跑相邻回归。断言正确时修改实现。若需求理解确有偏差，先更正契约，再重新确认红灯。
5. **重构。** 全部相关测试通过后再去重、改善命名、提取必要的辅助逻辑。每次整理后复跑，保持行为稳定。新功能从下一条失败测试开始。
6. **交付前复核。** 按仓库支持的方式跑适用的完整测试集。逐条记录失败、跳过、警告和未运行的范围。已有失败也要说明，依据基线区分来源，避免顺手扩展修改范围。

## 示例：空白邮箱

约定提交纯空格邮箱会得到错误码 EMAIL_REQUIRED。下面用 TypeScript 风格表达测试，实际采用项目的接口和测试工具。

```ts
test("提交纯空格邮箱时返回必填错误", async () => {
  const result = await submitForm({ email: "   " })
  expect(result.error).toBe("EMAIL_REQUIRED")
})
```

先确认失败结果来自空白输入被接受。随后在适当的校验边界增加最小判断，通过后分别覆盖正常邮箱、空字符串和缺失字段。若需求涉及写入或发送，还需验证拒绝时没有产生对应副作用。使用本地可控替身，避免发送真实邮件。

## 如何写出可信的测试

- **独立确定预期。** 用手算的值、核实过的样例或含明确结果的表格。不调用被测代码或同一组辅助函数生成断言右侧。
- **锁定对外行为。** 优先断言用户收到的结果、实际状态变化、边界参数或副作用。检查源码是否包含一行文字，无法证明程序运行时使用了它。仅当精确文案、次数、顺序属于接口契约时才锁定这些值。
- **保留关键依赖。** 先弄清依赖产生的全部副作用。只替换慢速、不稳定或外部的边界，保留测试需要的读写和状态变化。替身保持真实字段结构，分别准备成功、失败和异常响应。
- **控制测试复杂度。** 测试专用清理、假数据和辅助方法保留在测试工具里。替身比测试逻辑还复杂时，考虑使用隔离的真实组件做集成测试。难以构造输入时检查接口是否耦合过多。
- **反向检验覆盖。** 假设实现选错分支、漏写状态、传错参数、提前返回、遗漏零值或权限验证。逐项指出哪条测试会失败。没有相应用例的高风险行为优先补齐。

## 偏离流程时

先写了实现、测试立刻通过、只验证了替身、想靠手工点击代替回归、无法解释失败，这些都提示需要重新校准。保留用户和其他协作者已有的代码。在隔离样本中重建失败条件，再验证修复，不把事后补测描述为测试先行。

对一次性原型、纯配置或生成物，按任务约定选择针对生成源、配置加载或最终产物的检查。明确说明未采用完整 TDD 的范围。交付时列出关键用例与对应结果。

---

## 来源与许可

本篇根据 [obra/superpowers v7.1.0 · test-driven-development](https://github.com/obra/superpowers/tree/522986dabe61efd8bee711a6ffe30df679cf6195/skills/test-driven-development) 中文改编，适配 Prism 单文件技能。流程可独立使用，遵循用户授权、当前环境限制及项目规范。

本篇已融合的配套文档包括 `writing-good-tests.md`。

```text
MIT License

Copyright (c) 2025 Jesse Vincent

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
