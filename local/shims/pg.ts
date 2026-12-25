// PGlite that says so when Postgres has died in it. PGlite 0.5 swallows whatever goes wrong inside Postgres and
// carries on. After a panic (no space left for a checkpoint) or a crash (out of memory) every further question gets
// an empty answer without an error: the diary would look empty, and what is written would seem to be saved. It even
// ends the statement that broke off, so half of it could stay.
import { PGlite, protocol, type Transaction } from '@electric-sql/pglite'

export class DatabaseDiedError extends Error {
  override name = 'DatabaseDiedError'
}

/** The status PGlite's Postgres leaves behind for an ordinary error in a statement (POSTGRES_MAIN_LONGJMP). */
const ORDINARY = 100

interface Mod {
  _pgl_setPGliteExitStatus: (n: number) => number
}

export class LivePGlite extends PGlite {
  /** Set once Postgres has died: nothing is asked any more, only a new one on the same files helps. */
  died = false
  onDeath: () => void = () => {}
  #watched: Mod | null = null

  /** PGlite asks for this status only after something was thrown. Anything but an ordinary error is the end. */
  #watch() {
    const mod = this.mod as unknown as Mod | undefined
    if (!mod || this.#watched === mod) return
    this.#watched = mod
    const status = mod._pgl_setPGliteExitStatus
    mod._pgl_setPGliteExitStatus = (n) => {
      const was = status(n)
      if (n === -2 && was !== ORDINARY) {
        this.died = true
        throw new DatabaseDiedError('the database stopped')
      }
      return was
    }
  }

  override execProtocolRawSync(message: Uint8Array): Uint8Array<ArrayBuffer> {
    if (this.died) throw new DatabaseDiedError('the database stopped')
    this.#watch()
    try {
      return super.execProtocolRawSync(message) as Uint8Array<ArrayBuffer>
    } catch (e) {
      // an ordinary error is an answer and does not come out here: whatever does left Postgres in the middle of something
      this.died = true
      this.onDeath()
      throw new DatabaseDiedError('the database stopped', { cause: e })
    }
  }

  /**
   * PGlite forgets the ROLLBACK when saving fails right after BEGIN (no space left). Everything after it would
   * run inside that forgotten transaction, be answered as saved, and be gone at the next start.
   */
  override _runExclusiveTransaction<T>(fn: () => Promise<T>): Promise<T> {
    return super._runExclusiveTransaction(async () => {
      try {
        return await fn()
      } catch (e) {
        if (!this.died && this.isInTransaction()) await this.execProtocol(protocol.serialize.query('ROLLBACK'), { syncToFs: false })
        throw e
      }
    })
  }

  #saving: Promise<void> | null = null
  #next: Promise<void> | null = null

  /**
   * PGlite answers at once when another save is already waiting for its turn: "saved" before it is.
   * Here whoever comes meanwhile waits for that one, which takes along what they changed.
   */
  override syncToFs(): Promise<void> {
    return (this.#next ??= (async () => {
      await this.#saving?.catch(() => {})
      this.#next = null
      this.#saving = super.syncToFs()
      await this.#saving
    })())
  }

  /** PGlite makes single statements safe before it answers, but forgets the COMMIT of a transaction. */
  override async transaction<T>(callback: (tx: Transaction) => Promise<T>): Promise<T> {
    const result = await super.transaction(callback)
    await this.syncToFs()
    return result
  }
}
