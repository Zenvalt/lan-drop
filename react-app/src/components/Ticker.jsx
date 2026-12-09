import { Fragment } from 'react';

const WORDS = [
  'SAME WIFI',
  'NO CLOUDS',
  'NO ACCOUNTS',
  'JUST DROP IT',
  'FILES STAY LOCAL',
  'NO CODES NEEDED',
];

function Group() {
  return (
    <div className="ticker__group">
      {WORDS.map((word) => (
        <Fragment key={word}>
          <span>{word}</span>
          <b>///</b>
        </Fragment>
      ))}
    </div>
  );
}

export default function Ticker() {
  return (
    <div className="ticker" aria-hidden="true">
      <div className="ticker__track">
        <Group />
        <Group />
      </div>
    </div>
  );
}
