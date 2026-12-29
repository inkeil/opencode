---
name: prism-superpowers-requesting-code-review
version: "1.0.0"
title: "Superpowers · 代码审查"
description: "完成重要功能、修复复杂问题或准备合并前，按需求和完整差异审查代码，分级反馈风险并复核修复结果。"
---
# 代码审查

在重要功能完成、复杂修复结束或准备合并前，让审查者依据原始需求和实际改动做独立判断。遇到争议或准备高风险重构时，也可以先审查当前基线。

## 准备审查范围

1. 列出目标、验收标准、明确排除项和影响范围。收集实现者的变更概述、验证命令与结果，核对结果对应的代码版本。
2. 用任务开始前的基线及目标版本确定范围。跨多次提交时，使用任务起点或与真实目标分支的共同祖先。不要默认上一条提交就是完整起点。尚未提交时还要检查暂存、未暂存及本任务相关的新文件，并排除他人无关改动。
3. 在只读条件下检查差异统计、完整差异、关键调用链和相关测试。分段检查大范围改动，标注未覆盖的部分。避免切换当前分支、暂存、写文件或改变工作区。
4. 有获准使用的独立审查者时，发送下面的最小材料。没有可用子任务能力时，使用相同清单在当前会话自审并明确标注。无需向外部服务发送代码、会话或凭据。
5. 已执行逐任务审查的计划，收尾时做一次整体审查，重点看跨任务接口、遗留意见和系统行为。避免重复相同范围的审查。

## 可直接填写的审查委托

> 请只读审查以下变更，自己核对证据，无需再委派。不要修改文件、索引、分支、历史或运行环境。
>
> - 实现概述和验收要求：[功能、用户角色、限制、计划或任务原文]
> - 审查范围：[基线、目标、工作区变更和相关文件]
> - 已有验证：[命令、执行环境、结果、已知缺口]
> - 重点风险：[受影响的数据、接口、历史兼容和失败路径]
>
> 逐项对照实现。除明确要求外，检查真实使用时容易遇到的输入和异常。区分已证实的缺陷、合理的风险与需要产品决定的取舍。给出证据，明确哪些行为未能核实及原因。

## 审查清单

- **需求。** 是否缺项、扩大范围或违背明确约束。偏差来自设计、计划还是实现。是否存在能让用户走入死路的操作顺序。
- **正确性。** 空值、异常、超时、重试、取消、权限变化、并发更新、资源释放、失败后的恢复与重复副作用。
- **结构。** 代码职责、错误处理、类型、性能、接口契约、与项目惯例的衔接。检查是否引入无用抽象或重复状态。
- **数据与交付。** 隐私和访问边界、旧版本兼容、迁移与回退、必要的文档和配置。特别检查旧数据与新默认值。
- **测试。** 核对测试是否触发真实行为，是否覆盖边界和集成点。报告无法从差异判断的部分。未运行的用例不得标为通过。

## 反馈格式与后续处理

先报告会阻塞使用的具体问题，按影响排序。每项附文件与行号、触发条件、预期与实际差异、用户影响、证据和最小修改建议。证据不足时标为待核实。

| 等级 | 判断示例 | 处理 |
| --- | --- | --- |
| 严重 Critical | 数据丢失、越权、主流程不可用 | 立即反馈并阻止带问题交付 |
| 重要 Important | 需求遗漏、错误结果、关键测试缺失 | 继续依赖该行为或合并前解决并复核 |
| 一般 Minor | 非阻塞的可读性、说明或体验建议 | 记录优先级和后续安排 |

列出有效的设计或测试证据、未覆盖范围、暂未裁定的问题及原因。结论选择“可合并”“修复后再评估”或“暂不可合并”，说明依据。仅有局部证据时限制结论范围。

对每条意见核实代码和测试。确属问题时，在获准修复的任务中修改并复跑对应检查，再逐条复核。意见有误时用可复现的证据解释。仅受托审查时提交报告并保留现场，审查结论本身不授予合并权限。

---

## 来源与许可

本篇根据 [obra/superpowers v7.1.0 · requesting-code-review](https://github.com/obra/superpowers/tree/522986dabe61efd8bee711a6ffe30df679cf6195/skills/requesting-code-review) 中文改编，适配 Prism 单文件技能。流程可独立使用，遵循用户授权、当前环境限制及项目规范。

本篇已融合的配套文档包括 `code-reviewer.md`。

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
