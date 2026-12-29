---
name: prism-superpowers-writing-plans
version: "1.0.0"
title: "Superpowers · 编写开发计划"
description: "已有需求或设计，需要在编码前拆解多步骤任务时，明确文件、接口、依赖、测试用例与验收标准。"
---
# 编写开发计划

让一位没有参与前期讨论的开发者，仅凭需求、计划和仓库就能理解每个决定、写出对应代码并验证结果。在写实现前，先读需求、现有实现、测试和项目约定。

## 先确定边界

1. 用一句话描述用户最终能完成什么。列出验收条件、不能破坏的旧行为、不在范围内的事项和待澄清的关键选择。
2. 先查现有入口、相邻实现、配置和实际可用的测试命令。明确哪些文件会新增、修改或读取，每个文件承担什么职责。优先复用现有机制，遵循仓库结构。
3. 对多个独立子系统分别列出可独立运行、验证的交付单元。将脚手架、配置、测试和文档并入对应功能任务。只有相邻任务可以分别验收、分别拒绝时才拆开。
4. 为每个任务写明依赖和对外约定。把各任务共享的版本、接口命名、平台、兼容性和限制集中列出，保留需求给定的精确数值。
5. 找出最可能遗漏的五类输入或故障条件，按真实影响排序。将每一项对应的预期行为和测试分配到负责该逻辑的任务中。数量不足时保留真实条目即可。

## 计划模板

以下方括号表示写作时需要填入的具体内容。最终交付前替换所有占位符。

```markdown
# [功能名] 开发计划

目标：[按用户可观察的结果描述]
方案：[用两三句话说明入口、数据流和改动范围]
技术与环境：[实际使用的依赖、版本和运行条件]
需求依据：[已确认的需求、设计文档位置或约定]

## 全局约束
- [平台、兼容性、权限、命名和数据保留等约束]

## 重点风险
- [触发条件] → [应有行为] → [负责的任务和用例]

## 任务 1　[可独立验证的结果]
- 前置任务：[无或编号]
- 新增、修改、测试：[逐项列出准确路径]
- 输入契约：[使用的已有接口、参数名、类型和约束]
- 输出契约：[后续依赖的函数签名、返回值、错误和副作用]
- [ ] 写出最小失败用例，标明输入和核心断言。
- [ ] 执行具体命令，说明应看到的失败及原因。
- [ ] 在指定位置实现约定的行为，写明关键选择和边界。
- [ ] 重跑用例，记录预期结果，再运行受影响的回归检查。
- [ ] 核对变更范围和任务验收项，整理交付记录。

## 整体验收
- [从真实入口到最终结果的步骤、命令、成功条件和失败恢复]
```

## 细化到可以执行

- 每一步只安排一个有可见结果的动作。测试步骤列出测试名、实际输入与断言。实现步骤明确路径、接口名、类型、参数和不可自行选择的规则。只有接口和用例仍不能说明算法时才给出关键伪代码。
- 验证步骤写明工作目录、仓库已经支持的命令、成功信号和有代表性的失败信号。涉及界面时补上角色、入口、操作顺序、反馈及重开后的状态。
- 示例：若需求要求拒绝空白标题，计划可写“给创建接口传入三个空格，断言返回必填错误且记录数量不变”。再明确承载这个行为的已有文件、接口和测试命令。避免只写“补充校验”。

## 自审与交接

逐条把需求映射到任务和验收方式。检查任务之间的函数名、类型、字段和路径是否一致，有没有循环依赖、重复修改同一处或隐含的前置步骤。检查所有重点风险是否已有用例。删掉空泛步骤、重复实现和需求范围外的扩展。

用户只要计划时直接交付计划。需要落盘且获准时，遵循指定位置和项目惯例，缺省可用 `docs/superpowers/plans/YYYY-MM-DD-功能短名.md`，保留现有同名文件。不要仅为写计划创建分支、提交代码或启动开发。

在已有实施授权时保留用户指定的执行方式。依赖紧密、规模较小的任务适合按序完成，最后整体复核。任务边界清楚、错误代价较高且具备相应能力时，可由独立执行者逐项实现并审查。若关键需求或权限仍待决定，列出选项、影响和建议。

---

## 来源与许可

本篇根据 [obra/superpowers v7.1.0 · writing-plans](https://github.com/obra/superpowers/tree/522986dabe61efd8bee711a6ffe30df679cf6195/skills/writing-plans) 中文改编，适配 Prism 单文件技能。流程可独立使用，遵循用户授权、当前环境限制及项目规范。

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
