import { createContext, useContext } from "react"

export const ConsoleContext = createContext(null)
export function useConsole() {
  return useContext(ConsoleContext)
}
