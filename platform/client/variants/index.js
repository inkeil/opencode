// OpenCode restores a session's exact variant even after the workspace catalog changes.
// Resolve against the current catalog per request, without rewriting the saved selection.
export default {
  id: "prism.variants",
  async setup(ctx) {
    await ctx.session.hook(
      "experimental.model.resolve",
      async (event) => {
        const { providerID, id, variant } = event.model
        if (providerID !== "prism" || !variant || variant === "default") return
        const { data } = await ctx.model.list()
        const model = data.find((entry) => entry.providerID === providerID && entry.id === id)
        if (!model || model.variants?.some((option) => option.id === variant)) return
        // Replace the reference. Mutating it in place bypasses OpenCode's change detection.
        event.model = { providerID, id }
      },
      { providerID: "prism" },
    )
  },
}
