import React from "react";

const FEATURES = [
  { name: "Health checks", text: "Calls your services as often as every 5 seconds and records uptime and response times." },
  { name: "Alert rules", text: "Failed checks in a row, slow answers, or too many reported errors." },
  { name: "Incidents", text: "Open by themselves, show who took over, and resolve after a set number of good checks." },
  { name: "Error grouping", text: "Reports with the same cause become one entry, with a count and a stack trace." },
  { name: "Slack alerts", text: "A message when an incident opens and resolves. If Slack is down, it is sent later." },
  { name: "Roles", text: "Viewers can look at everything they need. Only admins can change something." },
];

export function Features() {
  return (
    <section aria-labelledby="features" className="home-section border-t border-line">
      <div className="mx-auto max-w-[1240px] px-5 py-16 md:px-10 lg:py-24">
        <h2 id="features" className="home-h2 max-w-[16ch]">
          What you need when <em>something breaks</em>
        </h2>
        {/* The lines are the gaps between the cells. */}
        <ul className="mt-12 grid gap-px border-y border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(({ name, text }) => (
            <li key={name} className="bg-canvas py-7 sm:px-7 sm:py-9 sm:max-lg:odd:pl-0 lg:[&:nth-child(3n+1)]:pl-0">
              <h3 className="text-xl font-medium">{name}</h3>
              <p className="mt-2 max-w-[38ch] leading-relaxed text-muted">{text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
