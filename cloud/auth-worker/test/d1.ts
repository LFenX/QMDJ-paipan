/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

type Value = string | number | null

class Statement {
  db: DatabaseSync
  sql: string
  args: Value[]

  constructor(db: DatabaseSync, sql: string, args: Value[] = []) {
    this.db = db
    this.sql = sql
    this.args = args
  }

  bind(...args: Value[]) {
    return new Statement(this.db, this.sql, args)
  }

  async first() {
    return this.db.prepare(this.sql).get(...this.args) ?? null
  }

  execute() {
    const stmt = this.db.prepare(this.sql)
    if (stmt.columns().length) {
      const results = stmt.all(...this.args)
      const changes = this.db.prepare('SELECT changes() AS n').get()!.n
      return { success: true, results, meta: { changes: Number(changes) } }
    }
    return { success: true, results: [], meta: { changes: Number(stmt.run(...this.args).changes) } }
  }

  async all() {
    return this.execute()
  }

  async run() {
    return this.execute()
  }
}

export function openLocalD1() {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'))
  return {
    prepare: (sql: string) => new Statement(db, sql),
    async batch(statements: Statement[]) {
      // D1 的批量语句在同一笔事务中执行，测试时也不能在中途让出执行权。
      db.exec('BEGIN')
      try {
        const results = statements.map(s => s.execute())
        db.exec('COMMIT')
        return results
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
    },
    raw: db,
  }
}
