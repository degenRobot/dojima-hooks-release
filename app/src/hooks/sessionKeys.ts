import { useSyncExternalStore } from 'react'
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'
import type { Hex } from 'viem'
import type { TypedSigner } from '@dojima/risex'

/**
 * Browser-held keys for the testnet showcase: session keys (one per trading account) and the playground's
 * throwaway wallet. They live in memory, and in sessionStorage only when the visitor ticks "keep for this tab",
 * so closing the tab forgets them. Nothing here is ever sent anywhere: only signatures leave the page.
 */
const STORAGE = 'dojima.testnet.keys'
type Entry = { key: Hex; created: number; persist: boolean }

function load(): Record<string, Entry> {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE) ?? '{}')
  } catch {
    return {}
  }
}
let entries: Record<string, Entry> = typeof window === 'undefined' ? {} : load()
const listeners = new Set<() => void>()
function commit(next: Record<string, Entry>) {
  entries = next
  try {
    const kept = Object.fromEntries(Object.entries(next).filter(([, e]) => e.persist))
    if (Object.keys(kept).length) sessionStorage.setItem(STORAGE, JSON.stringify(kept))
    else sessionStorage.removeItem(STORAGE)
  } catch {
    /* storage blocked: memory only */
  }
  for (const l of listeners) l()
}

const accounts = new Map<Hex, PrivateKeyAccount>()
function account(key: Hex) {
  let a = accounts.get(key)
  if (!a) accounts.set(key, (a = privateKeyToAccount(key)))
  return a
}

/** A viem LocalAccount as the package's TypedSigner. */
export function asSigner(a: PrivateKeyAccount): TypedSigner {
  return { address: a.address, signTypedData: (d) => a.signTypedData(d as never) }
}

export function useBrowserKey(slot: string | undefined) {
  const entry = useSyncExternalStore(
    (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
    () => (slot ? entries[slot.toLowerCase()] : undefined),
  )
  const local = entry ? account(entry.key) : undefined
  return {
    account: local,
    signer: local ? asSigner(local) : undefined,
    persisted: entry?.persist ?? false,
    created: entry?.created,
    create(persist = false) {
      if (!slot) throw new Error('No account selected')
      const key = generatePrivateKey()
      commit({ ...entries, [slot.toLowerCase()]: { key, created: Date.now(), persist } })
      return asSigner(account(key))
    },
    forget() {
      if (!slot) return
      const next = { ...entries }
      delete next[slot.toLowerCase()]
      commit(next)
    },
  }
}
