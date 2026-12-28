import { useEffect, useRef, useState } from "react"
import { Search as SearchIcon, X, Inbox, Info, Copy, Check } from "lucide-react"

const tones = {
  green: "bg-emerald-50 text-emerald-800",
  gray: "bg-slate-100 text-slate-600",
  amber: "bg-amber-50 text-amber-900",
  red: "bg-red-50 text-red-700",
  blue: "bg-sky-50 text-sky-800",
}
export const num = (n) => Number(n || 0).toLocaleString("zh-CN")
export const date = (t) => (t ? new Date(t).toLocaleString("zh-CN", { hour12: false }) : "—")

export function Button({ variant = "primary", size, children, className = "", type = "button", ...rest }) {
  return (
    <button
      type={type}
      className={["btn", "btn-" + variant, size === "sm" && "btn-sm", className].filter(Boolean).join(" ")}
      {...rest}
    >
      {children}
    </button>
  )
}
export function Panel({ title, description, actions, children, className = "", ...rest }) {
  return (
    <section className={"panel " + className} {...rest}>
      {(title || description || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div>
            {title && <h2 className="text-[16px] font-semibold tracking-tight">{title}</h2>}
            {description && <div className="mt-1 text-[13px] leading-relaxed text-slate-500">{description}</div>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  )
}
export function Badge({ children, tone = "gray", className = "" }) {
  return (
    <span
      className={
        "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap " +
        tones[tone] +
        " " +
        className
      }
    >
      {children}
    </span>
  )
}
export function Notice({ tone = "blue", children, className = "" }) {
  return (
    <div
      className={
        "flex items-start gap-2 rounded-lg px-3.5 py-3 text-[13px] leading-relaxed " + tones[tone] + " " + className
      }
      role={tone === "red" ? "alert" : "status"}
    >
      <Info size={16} className="mt-0.5 shrink-0" />
      <div className="min-w-0 wrap-anywhere">{children}</div>
    </div>
  )
}
export function Modal({ title, description, children, onClose, wide }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    dialog.querySelector("input:not([type=hidden]):not([disabled]),select:not([disabled]),textarea")?.focus()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={typeof title === "string" ? title : undefined}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      className={"modal " + (wide ? "max-w-[760px]" : "max-w-[480px]")}
    >
      <div className="mb-5 flex items-start justify-between gap-4">
        <div className="min-w-0 wrap-anywhere">
          <h2 className="text-lg font-semibold">{title}</h2>
          {description && <div className="mt-1.5 text-[13px] leading-relaxed text-slate-500">{description}</div>}
        </div>
        <button type="button" onClick={onClose} aria-label="关闭" className="icon-btn -mt-1 -mr-1">
          <X size={18} />
        </button>
      </div>
      {children}
    </dialog>
  )
}
export function Field({ label, hint, children, className = "" }) {
  return (
    <label className={"grid min-w-0 gap-1.5 text-[13px] font-medium text-slate-700 " + className}>
      {label && <span>{label}</span>}
      {children}
      {hint && <span className="text-xs leading-relaxed font-normal text-slate-500">{hint}</span>}
    </label>
  )
}
export function Search({ value, onChange, placeholder = "搜索", className = "", ...rest }) {
  return (
    <div className={"relative min-w-0 " + className}>
      <SearchIcon size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400" />
      <input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        className="pl-9"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        {...rest}
      />
    </div>
  )
}
export function Empty({ title = "暂无记录", description, action }) {
  return (
    <div className="flex flex-col items-center gap-2 px-5 py-10 text-center">
      <div className="mb-1 rounded-2xl bg-slate-50 p-3 text-slate-400">
        <Inbox size={25} strokeWidth={1.5} />
      </div>
      <h3 className="font-medium text-slate-700">{title}</h3>
      {description && <div className="max-w-md text-[13px] text-slate-500">{description}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
export function Tabs({ items, value, onChange }) {
  return (
    <div className="inline-flex max-w-full gap-1 overflow-x-auto rounded-lg bg-slate-200/60 p-1">
      {items.map((x) => (
        <button
          type="button"
          key={x}
          aria-pressed={value === x}
          onClick={() => onChange(x)}
          className={
            "shrink-0 rounded-md px-3 py-1.5 text-[13px] font-medium " +
            (value === x ? "bg-white text-accent-text shadow-xs" : "text-slate-600 hover:text-accent-text")
          }
        >
          {x}
        </button>
      ))}
    </div>
  )
}
export function CopyValue({ value }) {
  const [copied, setCopied] = useState(false)
  const r = useRef()
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 2200)
    } catch {
      r.current.select()
    }
  }
  return (
    <div className="flex items-center gap-2">
      <input
        ref={r}
        readOnly
        value={value}
        aria-label="待复制内容"
        className="font-mono text-xs"
        onFocus={(e) => e.target.select()}
      />
      <Button variant="secondary" onClick={copy}>
        {copied ? <Check size={15} /> : <Copy size={15} />}
        {copied ? "已复制" : "复制"}
      </Button>
    </div>
  )
}
