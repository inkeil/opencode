import { createContext, useContext, useEffect, useRef, useState } from "react"
import { Notice } from "./ui"

const defaults = { name: "OpenCode Prism", subtitle: "智能体工作台", accent: "#335cff", logoUrl: "" }
const BrandContext = createContext(null)

export function useBrand() {
  return useContext(BrandContext)
}

function iconPath(path) {
  if (path) {
    try {
      const url = new URL(path, location.origin)
      if (url.origin === location.origin && !url.username && !url.password) return url.href
    } catch {
      // Retain the packaged logo if this server has an older configuration.
    }
  }
  return "/prism.svg"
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
  const [brand, setBrand] = useState(defaults)
  const [announcement, setAnnouncement] = useState("")
  const sequence = useRef(0)
  function apply({ brand, config }) {
    if (
      typeof brand?.name !== "string" ||
      !brand.name.trim() ||
      typeof brand.subtitle !== "string" ||
      typeof brand.logoUrl !== "string" ||
      typeof brand.accent !== "string" ||
      !/^#[a-f0-9]{6}$/i.test(brand.accent) ||
      typeof config?.announcement !== "string"
    )
      return
    sequence.current++
    setBrand(brand)
    setAnnouncement(config.announcement)
  }
  useEffect(() => {
    let last = 0
    async function load() {
      if (document.hidden || Date.now() - last < 5000) return
      last = Date.now()
      const id = ++sequence.current
      try {
        const response = await fetch("/api/client/bootstrap", {
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        })
        if (!response.ok) return
        const result = await response.json()
        if (id === sequence.current) apply(result)
      } catch {
        // Branding is optional. Keep the last good response without blocking sign-in.
      }
    }
    load()
    const timer = setInterval(load, 60000)
    document.addEventListener("visibilitychange", load)
    return () => {
      sequence.current++
      clearInterval(timer)
      document.removeEventListener("visibilitychange", load)
    }
  }, [])
  useEffect(() => {
    document.documentElement.style.setProperty("--brand", brand.accent)
    document.documentElement.style.setProperty("--brand-ink", foreground(brand.accent))
    document.querySelector('meta[name="theme-color"]').content = brand.accent
    document.querySelector('link[rel="icon"]').href = iconPath(brand.logoUrl)
  }, [brand.accent, brand.logoUrl])
  return <BrandContext.Provider value={{ brand, announcement, apply }}>{children}</BrandContext.Provider>
}

export function BrandIcon({ logoUrl, className = "size-8" }) {
  const path = iconPath(logoUrl)
  return (
    <img
      src={path}
      alt=""
      referrerPolicy="no-referrer"
      className={"shrink-0 object-contain " + className}
      onError={(e) => {
        if (e.currentTarget.getAttribute("src") !== "/prism.svg") e.currentTarget.src = "/prism.svg"
      }}
    />
  )
}

export function Announcement() {
  const { announcement } = useBrand()
  if (!announcement) return null
  return <Notice className="mb-5 whitespace-pre-line">{announcement}</Notice>
}
