---
name: prism-superpowers-subagent-driven-development
version: "1.0.0"
title: "Superpowers · 多智能体协作开发"
description: "按已确认的开发计划逐项实施时，协调独立的执行者与审查者，处理任务依赖、修复复核、断点恢复和最终验收。"
---
# 多智能体协作开发

用独立执行者完成一个可验收任务，用另一位审查者核对需求与质量，再做一次跨任务的整体审查。适用于已有清晰计划、能划分责任边界、用户允许协作的场景。

先检查当前会话的能力和授权。使用客户端已提供的子任务工具，不要求额外插件、脚本或外部账号。若工具不可用、用户要求单人执行或任务紧密耦合，则按同一清单在当前会话逐项实施和自审。清楚标明实际执行方式，只有其他审查者参与后才可称为独立审查。

## 1. 执行前检查与恢复

- 阅读需求、计划、全局限制、依赖及收尾验收。记录当前工作区、分支、任务开始前的版本与已有修改。确认工作范围适合实施，保留他人的变更。不要因加载技能而切换分支、提交、合并、推送、创建或删除工作区。
- 逐任务检查文件路径、测试、实现与约束是否一致。每对共享接口或文件的任务再记一行，列明提供方、使用方、签名、修改顺序和冲突。对照需求解决可逆的小分歧，记下决定、原因和判断错误的代价。
- 用会话的待办或获准使用的项目记录维护进度。按计划标识和版本区分不同工作，保存每项任务的基线、执行者、变更、验证、审查、修复轮次、暂缓项和结果。不要把会话历史、凭据或用户数据写入交接材料。
- 恢复时先匹配计划和实际代码。已完成且证据仍有效的任务跳过，修复中的任务从上一轮结果继续。计划、代码或环境有变化时重新检查受影响项。其他计划的记录保持原样。
- 机械且同类的小改动可以合并成一个任务。每个有独立判断、测试或风险的任务单独委派。同一工作区按顺序执行写入，避免多个执行者同时改动同一文件或依赖尚未确认的接口。

## 2. 执行者委托模板

在派发前记录该任务的实际基线。把以下内容补全，仅提供本任务需要的资料。

> 你负责 [任务编号、目标和完整验收条件]。全局约束为 [必要限制]。可改范围为 [准确文件或模块]，依赖接口为 [签名、字段、前置结果]。已有改动与已知风险为 [内容]。不要自行再委派，不要覆盖现有改动或扩展权限。
>
> 先核对本地实现和任务约定。适用时先写最小测试，确认因预期行为缺失而失败，再完成最小实现并复测。核对差异、错误路径、接口与兼容性，整理自审结果。
>
> 返回状态、实际变更、运行的命令与结果、失败或跳过项、尚存风险和需要补充的信息。不要把猜测写成实测结论。

| 返回状态 | 协调者的处理 |
| --- | --- |
| DONE | 核实变更和测试证据，进入只读审查 |
| DONE_WITH_CONCERNS | 优先处理正确性或范围疑问，普通观察项记录后送审 |
| NEEDS_CONTEXT | 补充缺少的需求、接口或现场信息，再继续 |
| BLOCKED | 定位依赖、权限、复杂度或计划错误，调整输入或拆分任务后重试 |

结合任务难度和用户允许的资源安排执行者。错误重复出现时，先改变证据、上下文或任务划分，避免原样重派。不得自行切换收费服务或扩大数据暴露范围。

## 3. 独立任务审查模板

给新审查者提供任务原文、全局约束、执行报告、实际变更和验证证据。差异范围从派发前到当前，覆盖全部相关提交及本任务未提交、新增文件。不要只取最后一次提交，也不要在委托里预先暗示结论。

> 请只读审查 [任务要求和限制]、[实现报告]、[完整差异与对应版本]。不要修改工作区或继续委派。先按需求逐条判断满足、缺失或仅凭差异无法确认，列明证据。再检查实现质量、错误处理、兼容性、数据安全以及测试能否发现真实错误。
>
> 报告有依据的优点和问题。每条问题注明位置、触发条件、影响、修正建议和级别。严重问题包括用户数据丢失、越权或核心功能损坏。重要问题包括需求落空、结果错误或关键行为缺乏保护。一般问题为非阻塞改善。若问题源自计划本身，请明确指出。分别给出需求符合性和质量结论。

协调者对每项“无法确认”查看未改动代码、跨任务依赖或实际运行结果。若确认有缺口，进入修复流程。若仍无法核实，保留未验证状态。计划与审查冲突时对照真实需求，记录依据和影响。

## 4. 修复与复核

需求遗漏、严重或重要问题进入修复。一般问题记录后带给最终审查。每轮包括一次修复和一次限定范围的复核，每项任务最多五轮。

1. 前三轮优先让原执行者带着明确问题和证据修正。无法继续原会话时，给新执行者提供原任务、前次报告与未解决清单。
2. 第四、五轮采用新视角复查根因，在已授权的资源内更换适当执行者。遇到越权、不可逆后果或设计根本不成立时，立即暂停相关动作，无需等到上限。
3. 每轮复跑覆盖修订的测试，核查测试文件、命令及实际结果。保留上次审查对应的版本，针对新差异逐项复核。

> 复核委托：请只读核对 [旧问题列表] 与 [本轮变更和验证结果]。逐条返回“已解决”或“未解决”以及证据，列出本轮改动新引入的严重或重要问题。与本轮无关的观察单独记录。

五轮后仍有争议时停止重复派发，逐项说明证据和决定。真实且影响后续任务的问题阻止相关工作继续。可独立推进的任务继续进行。暂缓项写明影响与后续责任。次数用尽不能视为通过。

## 5. 整体审查和交付

先完成计划末尾的独立检查，逐项对照预期。再让一位新的只读审查者核对从计划开始到当前的全部变更。

> 整体审查委托：对照 [原始需求、完整差异、测试结果、暂缓项和各次决定]，重点核对用户完整路径、跨模块契约、兼容与迁移、失败恢复、权限和测试缺口。按影响报告问题及证据，明确未覆盖范围，并给出是否适合交付的结论。

相互关联的问题汇总给一位执行者处理，针对修正做一次集中复核。仍未解决的风险明确告知用户。最终报告列出实际工作范围、验证证据、协作方式、关键决定和代价、暂缓事项与阻塞项。保留用户已有工作和授权范围外的资源。

---

## 来源与许可

本篇根据 [obra/superpowers v7.1.0 · subagent-driven-development](https://github.com/obra/superpowers/tree/522986dabe61efd8bee711a6ffe30df679cf6195/skills/subagent-driven-development) 中文改编，适配 Prism 单文件技能。流程可独立使用，遵循用户授权、当前环境限制及项目规范。

本篇已融合的配套文档包括 `implementer-prompt.md`、`task-reviewer-prompt.md`、`references/branch-guard.md`、`references/resuming.md`、`references/preflight.md`、`references/batching.md`、`references/handling-reports.md`、`references/cannot-verify.md`、`references/fix-loop.md`、`references/final-review.md`、`re-review-prompt.md`。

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
