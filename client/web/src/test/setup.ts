import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  document.cookie = 'qmdj-theme=; path=/; max-age=0; SameSite=Strict'
  delete document.documentElement.dataset.theme
})
