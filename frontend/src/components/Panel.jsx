export default function Panel({ title, question, children }) {
    return (
      <section className="border border-line bg-surface p-6 sm:p-8">
        <h2 className="text-base font-semibold text-paper">{title}</h2>
        <p className="mt-1.5 max-w-xl text-[13px] text-fog">{question}</p>
        <div className="mt-6">{children}</div>
      </section>
    );
  }