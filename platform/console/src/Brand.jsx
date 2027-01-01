import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react"
import fallback from "../public/huanghuai.png?inline"
import { Notice } from "./ui"

export const defaultBrand = {
  name: "数智黄淮",
  filePrefix: "SmartHuanghuai",
  subtitle: "黄淮学院智能体工作台",
  accent: "#004E8C",
  logoUrl: "",
  iconUrl: "",
  vendor: "黄淮学院",
  copyright: "",
}
const BrandContext = createContext(null)
// Browser storage is scoped to the gateway origin. Never persist a raw admin or desktop response.
const displayKey = "prism:display:v1"
const picturesKey = "prism:pictures:v1"

export function useBrand() {
  return useContext(BrandContext)
}

function iconPath(path) {
  return typeof path === "string" && /^\/api\/client\/logo\/[a-f0-9]{64}$/.test(path) ? path : ""
}

function text(value, max) {
  return typeof value === "string" && value.length <= max && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)
}

function display(data) {
  const b = data?.brand
  const announcement = data?.config?.announcement
  if (
    !text(b?.name, 36) ||
    !b.name.trim() ||
    !text(b.subtitle, 90) ||
    !text(b.vendor ?? "", 64) ||
    !text(b.copyright ?? "", 120) ||
    !text(announcement, 300) ||
    typeof b.accent !== "string" ||
    !/^#[0-9a-f]{6}$/i.test(b.accent)
  )
    return
  return {
    brand: {
      name: b.name,
      subtitle: b.subtitle,
      vendor: b.vendor ?? "",
      copyright: b.copyright ?? "",
      accent: b.accent,
      logoUrl: iconPath(b.logoUrl),
      iconUrl: iconPath(b.iconUrl),
    },
    config: { announcement },
  }
}

function stored(key) {
  try {
    return JSON.parse(localStorage.getItem(key))
  } catch {
    return null
  }
}

function remember(key, value) {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value))
    else localStorage.removeItem(key)
  } catch {
    // Private browsing or full storage must not block sign-in.
  }
}

function initial() {
  try {
    const seed = document.getElementById("app").dataset.display
    const data = seed && display(JSON.parse(seed))
    if (data) return { ...data, embedded: true }
  } catch {
    // A static deployment can also start without an embedded display snapshot.
  }
  return display(stored(displayKey)) || { brand: defaultBrand, config: { announcement: "" } }
}

function options() {
  return { credentials: "omit", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000) }
}

// Only cache the gateway's two content-addressed PNGs. Never reuse a prior logo after an explicit reset.
async function picture(path, backup) {
  try {
    const response = await fetch(path, options())
    if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "image/png") throw Error()
    const blob = await response.blob()
    if (blob.size > 131072) throw Error()
    const image = await createImageBitmap(blob)
    image.close()
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.onerror = reject
      reader.readAsDataURL(blob)
    })
    return { path, data, source: path }
  } catch {
    if (
      typeof backup === "string" &&
      backup.length <= 175000 &&
      /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(backup)
    ) {
      return { path, data: backup, source: backup }
    }
    return { path, source: "" }
  }
}

// Pick an accessible foreground for the administrator's chosen button background.
export function foreground(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v < 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#000" : "#fff"
}

export function BrandProvider({ children }) {
  const [view, setView] = useState(initial)
  const [pictures, setPictures] = useState({})
  const { brand, config } = view
  const sequence = useRef(0)
  function apply(response) {
    const data = display(response)
    if (!data) return
    sequence.current++
    setView(data)
    remember(displayKey, data)
  }
  useEffect(() => {
    if (view.embedded) remember(displayKey, { brand, config })
    async function load() {
      if (document.hidden) return
      const id = ++sequence.current
      try {
        const response = await fetch("/api/client/bootstrap", options())
        if (!response.ok) return
        const result = await response.json()
        if (id === sequence.current) apply(result)
      } catch {
        // Keep the last good response without blocking sign-in or interrupting a draft.
      }
    }
    function changed(event) {
      if (event.key !== displayKey || !event.newValue) return
      const data = display(stored(displayKey))
      if (!data) return
      sequence.current++
      setView(data)
    }
    load()
    const timer = setInterval(load, 60000)
    document.addEventListener("visibilitychange", load)
    window.addEventListener("online", load)
    window.addEventListener("storage", changed)
    return () => {
      sequence.current++
      clearInterval(timer)
      document.removeEventListener("visibilitychange", load)
      window.removeEventListener("online", load)
      window.removeEventListener("storage", changed)
    }
  }, [])
  useEffect(() => {
    const paths = [...new Set([brand.logoUrl, brand.iconUrl].filter(Boolean))]
    // These URLs include the file digest. Only retry failed downloads on an unchanged revision.
    if (paths.length && paths.length === Object.keys(pictures).length && paths.every((path) => pictures[path] === path))
      return
    const cached = stored(picturesKey)
    let stale = false
    Promise.all(paths.map((path) => picture(path, cached?.[path]))).then((items) => {
      if (stale) return
      const images = items.filter((item) => item.data)
      remember(picturesKey, images.length && Object.fromEntries(images.map((item) => [item.path, item.data])))
      setPictures(Object.fromEntries(items.map((item) => [item.path, item.source])))
    })
    return () => {
      stale = true
    }
  }, [brand])
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--brand", brand.accent)
    document.documentElement.style.setProperty("--brand-ink", foreground(brand.accent))
    document.querySelector('meta[name="theme-color"]').content = brand.accent
    const icon = (pictures[brand.iconUrl] ?? brand.iconUrl) || (pictures[brand.logoUrl] ?? brand.logoUrl) || fallback
    document.querySelector('link[rel="icon"]').setAttribute("href", icon)
  }, [brand, pictures])
  return (
    <BrandContext.Provider value={{ brand, announcement: config.announcement, apply, pictures }}>
      {children}
    </BrandContext.Provider>
  )
}

export function BrandIcon({ logoUrl, className = "size-8" }) {
  const { pictures } = useBrand()
  const path = iconPath(logoUrl)
  return (
    <img
      src={(pictures[path] ?? path) || fallback}
      alt=""
      referrerPolicy="no-referrer"
      className={"shrink-0 object-contain " + className}
      onError={(e) => {
        if (e.currentTarget.getAttribute("src") !== fallback) e.currentTarget.src = fallback
      }}
    />
  )
}

export function Credits({ className = "" }) {
  const { brand } = useBrand()
  if (!brand.vendor && !brand.copyright) return null
  return (
    <footer className={"flex flex-wrap gap-x-3 gap-y-1 text-xs leading-relaxed wrap-anywhere " + className}>
      {brand.vendor && <span>{brand.vendor}</span>}
      {brand.copyright && <span>{brand.copyright}</span>}
    </footer>
  )
}

export function Announcement() {
  const { announcement } = useBrand()
  if (!announcement) return null
  return <Notice className="mb-5 whitespace-pre-line">{announcement}</Notice>
}
