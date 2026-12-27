// One extra processor core for the fast filters.
onmessage = async ({ data: { module, memory, sp, n } }) => {
  const { exports: x } = await WebAssembly.instantiate(module, { env: { memory } })
  x.__stack_pointer.value = sp; postMessage('up'); x.helper(n)
}
