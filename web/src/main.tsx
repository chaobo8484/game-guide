import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
// uiarc (Arc) 的设计 token。必须全局加载一次，供 components/arc 下的组件使用。
// 注意：该文件在 :root 上定义的变量已做前缀隔离（--arc-text-*），
// 不会覆盖 Tailwind 的 --text-* 字号 token；全局 focus 规则也已移除，
// 焦点样式只作用于 Arc 组件自身。
import './components/arc/foundation.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
