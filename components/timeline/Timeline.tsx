import React from "react";
import { timeline } from "./data";
import styles from "./timeline.module.css";

const monthName = (date: string) => {
  const [year, month] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, 1))
  );
};

export default function Timeline() {
  const years = Array.from(new Set(timeline.map((group) => group.date.slice(0, 4))));
  const total = timeline.reduce((count, group) => count + group.events.length, 0);

  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <p className={styles.eyebrow}>The story so far</p>
        <h1>Project timeline</h1>
        <p className={styles.intro}>
          From early camera and DMD control to automated experiments, distributed
          analysis, and an instrument assistant. Explore how Luminos has grown,
          one month at a time.
        </p>
        <p className={styles.context}>
          {total} milestones · {years[years.length - 1]}–{years[0]} · Dates mark when progress was recorded, rather than a formal release.
        </p>
      </header>

      <nav className={styles.yearNav} aria-label="Jump to a year">
        <span>Jump to</span>
        {years.map((year) => <a href={"#year-" + year} key={year}>{year}</a>)}
      </nav>

      <div className={styles.years}>
        {years.map((year) => {
          const months = timeline.filter((group) => group.date.startsWith(year + "-"));
          const count = months.reduce((sum, group) => sum + group.events.length, 0);
          return (
            <section className={styles.year} id={"year-" + year} key={year} aria-labelledby={"heading-" + year}>
              <div className={styles.yearHeading}>
                <h2 id={"heading-" + year}>{year}</h2>
                <span>{count} milestones</span>
              </div>
              <ol className={styles.months}>
                {months.map((group) => (
                  <li className={styles.month} key={group.date}>
                    <div className={styles.date}>
                      <time dateTime={group.date}>{monthName(group.date)}</time>
                      <span>{year}</span>
                    </div>
                    <div className={styles.rail} aria-hidden="true"><span /></div>
                    <ol className={styles.cards} aria-label={monthName(group.date) + " " + year + " milestones"}>
                      {group.events.map((event) => (
                        <li className={styles.card} key={event.title}>
                          <h3>{event.title}</h3>
                          <p>{event.description}</p>
                        </li>
                      ))}
                    </ol>
                  </li>
                ))}
              </ol>
            </section>
          );
        })}
      </div>

      <footer className={styles.footer}>
        <p>Explore Luminos in the <a href="/try-it">interactive demo</a> or learn about the <a href="/assistant">assistant</a>.</p>
      </footer>
    </div>
  );
}
