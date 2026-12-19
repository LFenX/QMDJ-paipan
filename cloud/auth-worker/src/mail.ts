/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { RequestError } from './types.ts'
import type { Env, Purpose } from './types.ts'

export type Mail = { email: string; purpose: Purpose; code: string }

export async function sendOTP(env: Env, { email, purpose, code }: Mail): Promise<void> {
  const action = { register: '注册账号', login: '登录账号', reset: '重设密码' }[purpose]
  if (!env.RESEND_API_KEY && env.DEV_MODE === 'true') {
    console.log(`[本地开发] ${action}验证码 ${code}`)
    return
  }
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) {
    throw new RequestError(502, 'mail_failed', '邮件服务尚未配置')
  }

  const subject = `奇门遁甲排盘 · ${action}验证码`
  const intro = `你正在为奇门遁甲排盘${action}。请在客户端输入以下验证码。`
  const tip = '验证码 10 分钟内有效，只能使用一次。请勿告诉他人。如非本人操作，请忽略此邮件。'
  const text = [intro, code, tip].join('\n\n')
  const html = `<div style="background:#f2efe6;padding:24px;color:#141413;font-family:'Microsoft YaHei',sans-serif">
    <div style="max-width:480px;margin:auto;background:#faf9f5;border:1px solid #e8e5db;border-radius:16px;padding:24px">
      <strong>奇门遁甲排盘</strong><p>${intro}</p>
      <p style="color:#c96442;font:700 32px monospace;letter-spacing:6px">${code}</p>
      <p style="font-size:14px;color:#73726c">${tip}</p>
    </div></div>`

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.MAIL_FROM, to: [email], subject, text, html }),
      // Workers 不支持 error。manual 不跟随跳转，3xx 按失败处理，密钥不会发往其他地址。
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    })
    if (response.ok) return
    console.error(`Resend HTTP ${response.status}`)
  } catch {
    // 上游异常可能含收件人或请求头，不能回传或记录。
  }
  throw new RequestError(502, 'mail_failed', '验证码发送失败，请稍后再试')
}
