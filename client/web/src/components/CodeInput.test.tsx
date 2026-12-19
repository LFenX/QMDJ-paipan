import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { CodeInput } from './CodeInput'
import { STRINGS } from '../strings'

function setup({ disabled = false, invalid = false } = {}) {
  const user = userEvent.setup()
  const changes = vi.fn()
  function Form() {
    const [value, setValue] = useState('')
    return (
      <>
        <label htmlFor="qm-auth-code">{STRINGS.authCodeLabel}</label>
        <CodeInput
          value={value}
          onChange={(next) => {
            setValue(next)
            changes(next)
          }}
          invalid={invalid}
          disabled={disabled}
        />
        {invalid && <p id="qm-auth-code-err">{STRINGS.authErrCodeInvalid}</p>}
      </>
    )
  }
  const { container } = render(<Form />)
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: STRINGS.authCodeLabel })
  const cells = Array.from(container.querySelectorAll<HTMLElement>('.qm-code-cell'))
  return { user, input, cells, changes }
}

describe('CodeInput', () => {
  it('keeps one accessible input, six visual cells and the validation message', () => {
    const { input, cells } = setup({ invalid: true })
    expect(screen.getAllByRole('textbox')).toHaveLength(1)
    expect(input).toHaveAttribute('inputmode', 'numeric')
    expect(input).toHaveAttribute('autocomplete', 'one-time-code')
    expect(input).not.toHaveAttribute('maxlength')
    expect(input).toBeInvalid()
    expect(input).toHaveAccessibleDescription(STRINGS.authErrCodeInvalid)
    expect(cells).toHaveLength(6)
    for (const cell of cells) expect(cell).toHaveAttribute('aria-hidden', 'true')
  })

  it('advances, backspaces, navigates, and overwrites without shifting later digits', async () => {
    const { input, cells, user } = setup()
    await user.type(input, '012')
    expect(input.selectionStart).toBe(3)
    expect(cells[3]).toHaveAttribute('data-active', 'true')
    await user.keyboard('{Backspace}')
    expect(input).toHaveValue('01')
    expect(input.selectionStart).toBe(2)
    await user.keyboard('23456')
    expect(input).toHaveValue('012345')
    await user.keyboard('{ArrowLeft}{ArrowLeft}{ArrowRight}')
    expect(input.selectionStart).toBe(5)
    await user.keyboard('{Home}{ArrowRight}89')
    expect(input).toHaveValue('089345')
    expect(input.selectionStart).toBe(3)
    await user.keyboard('{End}{Backspace}')
    expect(input).toHaveValue('08934')
    expect(cells.map((c) => c.textContent).join('')).toBe('08934')
  })

  it('corrects the digit under the pointer across the wider center gap', async () => {
    const { input, cells, user } = setup()
    await user.type(input, '024681')
    cells.forEach((cell, i) => {
      vi.spyOn(cell, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(10 + i * 50 + (i >= 3 ? 20 : 0), 0, 42, 50),
      )
    })
    fireEvent.click(input, { clientX: 198, detail: 1 })
    expect(input.selectionStart).toBe(3)
    await user.keyboard('9')
    expect(input).toHaveValue('024981')
    expect(input.selectionStart).toBe(4)
  })

  it.each(['123 456', '123-456', '１２３４５６', '邮件中 １2－3 / ４5６。'])(
    'replaces the entire value when pasting %s at an interior caret',
    async (text) => {
      const { user, input } = setup()
      await user.type(input, '998877')
      await user.keyboard('{Home}{ArrowRight}{ArrowRight}')
      await user.paste(text)
      expect(input).toHaveValue('123456')
      expect(input.selectionStart).toBe(6)
    },
  )

  it('normalizes an autofill without truncating at separators', () => {
    const { input } = setup()
    fireEvent.input(input, { target: { value: '０ １-２ ３-４ ５' }, inputType: 'insertReplacementText' })
    expect(input).toHaveValue('012345')
  })

  it('preserves interim IME text until composition ends and ignores a repeated final input', async () => {
    const { input, user, changes } = setup()
    await user.type(input, '01')
    changes.mockClear()
    fireEvent.compositionStart(input)
    fireEvent.input(input, { target: { value: '01er' }, isComposing: true })
    fireEvent.input(input, { target: { value: '01２３' }, isComposing: true })
    expect(changes).not.toHaveBeenCalled()
    fireEvent.compositionEnd(input, { data: '２３' })
    expect(input).toHaveValue('0123')
    fireEvent.input(input, { target: { value: '01２３' }, inputType: 'insertCompositionText' })
    await user.keyboard('45')
    expect(input).toHaveValue('012345')
  })

  it('keeps the suffix when an IME commits two replacement digits in the middle', async () => {
    const { input, user } = setup()
    await user.type(input, '012345')
    await user.keyboard('{Home}{ArrowRight}{ArrowRight}')
    fireEvent.compositionStart(input)
    fireEvent.input(input, {
      target: { value: '01７８2345', selectionStart: 4, selectionEnd: 4 },
      isComposing: true,
    })
    fireEvent.compositionEnd(input, { data: '７８' })
    expect(input).toHaveValue('017845')
    expect(input.selectionStart).toBe(4)
  })

  it('blocks editing when disabled', async () => {
    const { input, changes, user } = setup({ disabled: true })
    expect(input).toBeDisabled()
    await user.type(input, '１２3')
    expect(changes).not.toHaveBeenCalled()
    expect(input).toHaveValue('')
  })
})
