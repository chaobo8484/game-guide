/**
 * 「正在生成」指示器。
 *
 * 通过 Thread 的 Indicator 插槽注入，替换默认样式。
 *
 * 设计：三个圆点依次跳动，比静态文字更能传达"在干活"。
 * 用 animation-delay 错开，形成波浪效果。
 */

export function TypingIndicator() {
  return (
    <div
      className="flex items-center gap-1 py-1.5"
      role="status"
      aria-label="正在生成回复"
    >
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="size-1.5 rounded-full bg-muted-foreground/60 animate-[typing-bounce_1.2s_ease-in-out_infinite] motion-reduce:animate-none"
          style={{ animationDelay: `${i * 140}ms` }}
        />
      ))}
    </div>
  )
}
