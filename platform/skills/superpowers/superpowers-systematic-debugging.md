---
name: prism-superpowers-systematic-debugging
version: "1.0.0"
title: "Superpowers · 系统化问题排查"
description: "遇到报错、测试失败、构建故障、性能下降或偶发异常时，在提出修复方案前复现问题、追踪数据流并验证根因。"
---
# 系统化问题排查

先查明故障在哪里发生、由什么触发，再动手修复。时间紧、问题偶现或前几次修改没起效时，尤其要按顺序走完以下四步。

## 1. 固定现场，追踪根因

1. 写下触发动作、输入、预期、实际表现、频率和版本。区分用户报告、自己复现、尚待验证的推断。核对运行进程与当前源码是否对应。
2. 读完第一处错误及其上下文、警告、错误码、调用栈和位置。用不含用户数据的最小样例重复触发。无法复现时，先收集能够区分不同原因的证据。
3. 对照最后一次正常运行和首次失败，检查代码差异、依赖、构建产物、配置来源、权限、网络和平台条件。
4. 跨组件问题用同一次请求或同一轮构建串联证据。逐层核对输入、输出、配置是否到达及状态变化。只记录必要的类型、长度、是否存在和脱敏后的标识。找出首次偏离预期的边界。
5. 从错误点向上追踪。记录哪一个值出了问题、是谁传入、上层在哪里产生或替换了它。调用链中断时，在可控测试中于关键操作之前采集调用栈。找到第一个生成错误数据或破坏约束的位置。

**追踪示例。** 测试在源码目录意外写入文件。写入函数收到空路径，运行时把空路径解释为当前目录。往上追发现测试在初始化前读取了临时目录。可以在临时目录就绪后再取值，并在未就绪时给出清晰错误。先在一次性目录中验证全链路，保留现场文件。

## 2. 找到正常对照

优先找同一仓库里行为正确的相邻路径，读完整条调用链及前置条件。把成功与失败路径按输入、执行顺序、依赖、默认值、状态生命周期逐项比对。保留看似细小的差别。若某项差异不能解释现象，记下排除它的依据。

## 3. 一次验证一个假设

用一句话写明“因为观察到 Y，我怀疑 X。若成立，只改变 Z 就会出现 W”。选择最小、可撤回的检查，保持其余变量一致，记录实际结果。预测不成立就撤销本次实验造成的临时影响，更新假设。不要把未验证的多个改动叠在一起。

## 4. 修复并回归

- 获准改动后，先构造最小失败用例。确认它因原问题失败，记录失败信息。缺少测试框架时保留可重复的操作和断言。
- 一次只修复已证实的原因。复跑同一用例，再测正常路径、相邻边界、原用户操作及受影响的测试集。保留命令、版本、退出状态和剩余风险。
- 一次修复失败就带着新证据回到第一步。连续三次失败，暂停追加补丁，检查共享状态、组件耦合、契约和架构假设。向用户说明各次结果与需要决定的改动范围，再考虑扩大改动。
- 若证据指向外部故障、环境或时序，列明已排除项和剩余条件。只在确有必要且授权允许时设计有上限的重试、超时、诊断或错误提示，并检查重复执行的副作用。

## 三种辅助方法

- **追踪测试污染。** 在干净、隔离的环境下先单独运行失败用例，再按原顺序组合前序用例。逐步缩小导致失败的组合，检查谁先写入了共享状态、谁负责释放资源。
- **分层防护。** 在入口校验格式，在业务层验证状态是否合理，在环境边界限制危险副作用，在关键操作前留脱敏诊断。分别测试每层约束，确认其他入口也有保护。
- **按条件等待。** 在异步测试里等待真正需要的事件或状态。优先使用框架自带的等待与断言。轮询时每次重新读取状态，限制轮询频率、总时间和取消条件，超时记录最后状态。只有检验防抖等时间行为时才依照明确的时序规格推进时钟。

## 需要停下来核查的信号

急着先改一处试试、无法解释失败原因、想同时改三个变量、改了延时就算修好、每次修改在别处引出新问题，或用户指出现场与你的假设不符。此时先回到原始证据。

**交付记录**包括复现条件、最早偏差、根因及证据、修复范围、修复前后结果、尚未覆盖的场景。

---

## 来源与许可

本篇根据 [obra/superpowers v7.1.0 · systematic-debugging](https://github.com/obra/superpowers/tree/522986dabe61efd8bee711a6ffe30df679cf6195/skills/systematic-debugging) 中文改编，适配 Prism 单文件技能。流程可独立使用，遵循用户授权、当前环境限制及项目规范。

本篇已融合的配套文档包括 `root-cause-tracing.md`、`defense-in-depth.md`、`condition-based-waiting.md`。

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
