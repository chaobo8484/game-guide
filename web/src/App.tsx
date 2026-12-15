import { Thread } from '@/components/assistant-ui/elements/thread.aui'
import type { ThreadComponents } from '@/components/assistant-ui/elements/thread.aui'
import { ChatRuntimeProvider } from '@/components/chat/ChatRuntimeProvider'
import { ComposerModelSelector } from '@/components/chat/ComposerModelSelector'
import { TypingIndicator } from '@/components/chat/TypingIndicator'
import { TooltipProvider } from '@/components/ui/tooltip'

/**
 * 注入到 Thread 的自定义插槽。
 *
 * 用插槽而不是直接改 thread.aui.tsx，这样 assistant-ui 升级时可以整体替换
 * 生成的文件，不会冲掉我们的改动。
 *
 * 定义在模块作用域，避免每次渲染都创建新对象导致消息子树重渲染。
 */
const THREAD_COMPONENTS: ThreadComponents = {
  ComposerExtra: ComposerModelSelector,
  Indicator: TypingIndicator,
}

export default function App() {
  return (
    <TooltipProvider>
      <div className="flex h-full flex-col bg-background text-foreground">
        <main className="min-h-0 flex-1">
          <ChatRuntimeProvider>
            <Thread components={THREAD_COMPONENTS} />
          </ChatRuntimeProvider>
        </main>
      </div>
    </TooltipProvider>
  )
}
