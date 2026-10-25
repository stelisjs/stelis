export function OrderSteps({ current, tileId }: { current: 1 | 2 | 3; tileId?: string }) {
  const steps = [
    { label: "Oblik", href: `#/odabir/${tileId}` },
    { label: "Boje i završna obrada", href: tileId && `#/plocice/${tileId}` },
    { label: "Upit za ponudu", href: undefined },
  ];
  return (
    <ol className="progress order-steps" aria-label="Koraci odabira">
      {steps.map(({ label, href }, index) => {
        const number = index + 1;
        return (
          <li
            key={label}
            className={number === current ? "current" : number < current ? "done" : undefined}
            aria-current={number === current ? "step" : undefined}
          >
            <span className="number">0{number}</span>
            {number !== current && href ? <a href={href}>{label}</a> : label}
          </li>
        );
      })}
    </ol>
  );
}
