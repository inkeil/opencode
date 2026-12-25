import { useEffect, useRef, useState } from "react"
import { LoaderCircle } from "lucide-react"
import { useConsole } from "./context"
import { Button, Modal, Notice, num } from "./ui"

const tests = {
  text: ["文本问答", "发送简短问题并检查回复和用量。"],
  tools: ["工具调用", "请模型按指定格式调用一个示例函数。不会实际执行工具。"],
  stream: ["流式输出", "检查增量文本、结束标记和用量是否齐全。"],
  image: ["图片识别", "发送一张纯色测试图，请模型识别颜色。"],
  reasoning: ["推理输出", "按上游默认设置提问，检查响应中有无独立推理字段。不会显示推理内容。"],
}

export function ModelTest({ row, onClose }) {
  const { call } = useConsole()
  const [kind, select] = useState("text")
  const [results, setResults] = useState({})
  const [pending, setPending] = useState(false)
  const request = useRef()
  useEffect(() => () => request.current?.abort(), [])
  const last = results[kind]

  async function run() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    try {
      const data = await call("测试模型能力", { name: row.name, kind }, controller.signal)
      setResults((prev) => ({ ...prev, [kind]: data }))
    } catch (error) {
      if (!controller.signal.aborted) setResults((prev) => ({ ...prev, [kind]: { error: error.message } }))
    } finally {
      request.current = undefined
      setPending(false)
    }
  }

  return (
    <Modal title="测试模型能力" description={row.name + " · " + row.provider + " / " + row.remote} onClose={onClose}>
      <div className="space-y-4">
        <Notice tone="amber">
          每次测试会向已保存的上游发送一条样例，供应商可能收费。测试不扣工作区点数，也不会更改模型设置。
        </Notice>
        <div role="group" aria-label="选择测试项目" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {Object.entries(tests).map(([key, item]) => (
            <Button
              key={key}
              disabled={pending}
              aria-pressed={key === kind}
              variant="secondary"
              className="aria-pressed:border-emerald-600 aria-pressed:bg-emerald-50 aria-pressed:text-emerald-800"
              onClick={() => select(key)}
            >
              {item[0]}
            </Button>
          ))}
        </div>
        <p className="text-[13px] text-slate-600">{tests[kind][1]}</p>
        {pending ? (
          <Notice>正在等待供应商响应，最长 30 秒。关闭窗口会取消等待，已发送的请求仍可能计费。</Notice>
        ) : last?.error ? (
          <Notice tone="red">{last.error}</Notice>
        ) : last ? (
          <Notice tone="green">
            {tests[kind][0]}通过 · {num(last.latencyMs)} 毫秒 · {num(last.tokens)} tokens
          </Notice>
        ) : null}
      </div>
      <div className="modal-actions">
        <Button variant="secondary" onClick={onClose}>
          {pending ? "停止等待" : "关闭"}
        </Button>
        <Button onClick={run} disabled={pending}>
          {pending && <LoaderCircle size={15} className="animate-spin" />}
          {pending ? "测试中" : last ? "再次测试" : "发送测试请求"}
        </Button>
      </div>
    </Modal>
  )
}
