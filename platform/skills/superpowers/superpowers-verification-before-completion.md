---
name: prism-superpowers-verification-before-completion
version: "1.0.0"
title: "Superpowers · 完成前验证"
description: "准备宣布任务完成、缺陷已修复、测试通过或发起交付前，核对本次变更的实际运行结果、验收标准和遗漏项。"
---
# 完成前验证

每一条成功结论都要有当前版本的直接证据。改完代码、准备提交或交接时，先逐条核对，这也适用于“基本好了”“看起来正常”等暗示成功的说法。

## 做出结论前的五个动作

1. **确定依据。** 复读需求，把准备报告的每一条结论对应到能证明它的命令、操作或观测。先明确预期输出和失败条件。
2. **重新运行。** 在正确目录、目标构建和所需环境中完成相应检查。若代码、配置或依赖在上次检查后有变化，重新验证受影响的结论。
3. **读完结果。** 等待进程结束，核对退出状态、执行数量、失败数、跳过项、警告和产物。测试筛选错误、无用例运行、异步工作仍在进行都需要单独处理。
4. **对照证据。** 逐项判断通过、失败、未执行或证据不足。有失败时先记录，再在授权范围内处理并复测。环境或权限阻塞时说明原因和仍缺的证据。
5. **准确报告。** 只报告实际覆盖的范围。给出关键操作、结果、版本或产物，以及未覆盖场景。对被截断的日志或不确定结果，补查原始输出。

## 哪种证据能支持结论

| 准备报告的结论 | 至少要核对 |
| --- | --- |
| 测试通过 | 本次实际执行的测试范围、数量、失败和跳过项 |
| 静态检查通过 | 指定范围内的检查结果及未检查文件 |
| 构建成功 | 目标平台的完整构建结束，退出成功，预期产物存在 |
| 缺陷已修复 | 同样的输入和用户路径能在旧行为下触发问题，在新行为下得到预期结果 |
| 回归测试有效 | 能观察到正确原因造成的失败，以及改动后的通过 |
| 客户端功能可用 | 实际目标版本的入口、操作、反馈和持久化结果，注明使用真实或模拟服务 |
| 另一位执行者已完成 | 阅读实际差异和测试记录，独立复核关键路径与遗漏 |
| 需求已满足 | 每条验收标准都有可定位的证据，明确列出剩余缺口 |

## 处理常见边界

- 已有修复但缺少失败记录时，在隔离副本或可控夹具里让测试分别面对原行为和修复后的行为。保护当前工作区和未提交改动。无法建立可靠对照时，明确说只验证了修复后的表现。
- 仅有部分测试结果时，报告这部分结果。静态检查、编译、接口测试、端到端操作和真实部署分别判断。
- 多人协作中核对实际差异、修改时间和测试所对应的版本。另一位执行者的口头结论只用于定位证据。
- 不为取得验证结果擅自发布、使用付费服务或改动生产数据。可用隔离环境完成的先做，标明环境边界。

## 报告示例

以下为假设示例。某次修改后运行了 12 个相关用例，11 个通过，1 个因缺少浏览器而跳过。可以报告“11 个接口用例通过，浏览器登录流程未验证”，并说明如何补齐。把这次结果写成“登录功能完整通过”会掩盖遗漏。

**最后检查。** 上次运行成功、信心很足、只改了一行、别人已经测过、赶着交付，都无法替代本轮证据。缺少证据时直接记录真实状态。

---

## 来源与许可

本篇根据 [obra/superpowers v7.1.0 · verification-before-completion](https://github.com/obra/superpowers/tree/522986dabe61efd8bee711a6ffe30df679cf6195/skills/verification-before-completion) 中文改编，适配 Prism 单文件技能。流程可独立使用，遵循用户授权、当前环境限制及项目规范。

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
