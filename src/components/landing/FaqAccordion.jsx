import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { FAQ_ITEMS } from './demoHelpers';

function FaqAnswerContent({ item }) {
  if (!Array.isArray(item.parts) || item.parts.length === 0) {
    return <p>{item.answer}</p>;
  }
  return (
    <p>
      {item.parts.map((part, idx) =>
        part.to ? (
          <Link
            key={`${item.id}-link-${idx}`}
            to={part.to}
            className="font-medium text-primary underline decoration-primary/45 underline-offset-4 transition-colors hover:text-gold-soft focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {part.label}
          </Link>
        ) : (
          <React.Fragment key={`${item.id}-text-${idx}`}>{part.text}</React.Fragment>
        ),
      )}
    </p>
  );
}

export default function FaqAccordion() {
  const [openId, setOpenId] = useState(null);

  const toggle = (id) => {
    setOpenId((current) => (current === id ? null : id));
  };

  return (
    <div className="landing-surface mt-10 divide-y divide-white/[0.08] rounded-3xl">
      {FAQ_ITEMS.map((item) => {
        const isOpen = openId === item.id;
        const buttonId = `faq-btn-${item.id}`;
        const panelId = `faq-panel-${item.id}`;
        return (
          <div key={item.id} className="px-5 sm:px-7">
            <h3 className="m-0">
              <button
                type="button"
                id={buttonId}
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => toggle(item.id)}
                className="landing-pressable flex min-h-14 w-full items-center justify-between gap-4 py-4 text-left text-base font-semibold text-foreground hover:text-primary focus-visible:rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:py-5"
              >
                <span>{item.question}</span>
                <ChevronDown
                  className={`landing-faq-chevron h-5 w-5 shrink-0 text-muted-foreground ${
                    isOpen ? 'rotate-180 text-primary' : ''
                  }`}
                  aria-hidden
                />
              </button>
            </h3>
            <div
              id={panelId}
              role="region"
              aria-labelledby={buttonId}
              aria-hidden={!isOpen}
              data-open={isOpen ? 'true' : 'false'}
              className="landing-faq-body"
            >
              <div className="landing-faq-inner">
                <div className="pb-5 pr-6 text-sm leading-7 text-muted-foreground sm:pr-8 sm:text-base sm:leading-7">
                  <FaqAnswerContent item={item} />
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
