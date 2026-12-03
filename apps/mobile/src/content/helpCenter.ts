export interface HelpItem {
  q: string;
  a: string;
}

export interface HelpSection {
  heading: string;
  items: HelpItem[];
}

export const HELP_SECTIONS: HelpSection[] = [
  {
    heading: 'Getting started',
    items: [
      {
        q: 'What is KapitPondo?',
        a: 'KapitPondo is a digital paluwagan / cooperative fund manager. It records money that moves outside the app — cash, bank, or e-wallet transfers — but never holds or moves funds itself. A payment counts in the group fund once the Treasurer checks it arrived and approves it, and money only goes out when one officer approves it and the other releases it.',
      },
      {
        q: 'How do I join a group?',
        a: 'Ask your group\'s Organizer or Treasurer for its join code, then use "Join a group by code" from Profile. Your request goes in as Pending until an officer approves it — you\'ll be added as a Member once they do.',
      },
      {
        q: 'What can I do before my identity is verified?',
        a: 'You can join groups and contribute right away. Verification is only required to request a loan, create your own group, or be appointed Treasurer — actions that carry more trust. Check the verification card at the top of Profile for your current status.',
      },
    ],
  },
  {
    heading: 'Organizing a group',
    items: [
      {
        q: 'How do I organize a group?',
        a: [
          "1. Verify your identity (Profile) — it's required to create a group.",
          '2. On the home screen, tap + → Create Group. You become its Organizer.',
          '3. Share the group code with your members.',
          '4. Approve join requests as they come in.',
          '5. Appoint a Treasurer.',
          '6. Set up and activate the first cycle so members can start paying.',
        ].join('\n'),
      },
      {
        q: 'Where do I find my group code?',
        a: "It's shown on the Group Created screen, and beside your group's name at the top of your dashboard. Tap it to copy, then send it to your members.",
      },
      {
        q: 'How do I approve members who want to join?',
        a: "Join requests appear under pending actions on your Organizer dashboard. Approve or reject each one — a member can't contribute until they're approved.",
      },
      {
        q: 'How do I appoint a Treasurer?',
        a: 'From your dashboard, open Manage Officers and pick from your approved members. The Treasurer must be verified and can\'t be you — the Treasurer holds the cash and releases money, and you approve it.',
      },
      {
        q: 'How do I set up a cycle?',
        a: 'Open Configure Cycle from your dashboard. Fill in the cycle name, start date, and amount per head (the due day, late penalty, and loan settings are optional), then tap Create cycle. Finally, tap Activate this cycle — members can only pay into an active cycle.',
      },
      {
        q: 'What do I do while the cycle is running?',
        a: 'Watch your dashboard\'s pending actions: decide on loan requests, review penalties, and approve expenses and corrections. At the end of the cycle, check the year-end distribution the Treasurer prepares, approve it, then close the cycle.',
      },
    ],
  },
  {
    heading: 'Contributions & cycles',
    items: [
      {
        q: 'What is a "cycle"?',
        a: 'A cycle is one round of your group\'s fund — it sets the contribution frequency, the amount owed per head, and any penalty for late payments. Your Organizer configures each cycle before it opens.',
      },
      {
        q: 'What counts as proof of a contribution?',
        a: 'A photo of the receipt, bank transfer confirmation, or e-wallet (e.g. GCash) screenshot for the exact amount you paid. The Treasurer checks it against the money received and approves it — only then does it count toward your capital and the group fund.',
      },
      {
        q: 'Why does my payment still say "Waiting for approval"?',
        a: 'Payments count only after the Treasurer checks the money arrived and approves it (the Organizer approves the Treasurer\'s own). If something doesn\'t match, it\'s rejected with a reason and you can pay again.',
      },
    ],
  },
  {
    heading: 'Loans',
    items: [
      {
        q: 'How do I request a loan?',
        a: 'From your group, go to Loans and submit a request with the amount and purpose. Loan authorization is decided by the group Organizer; once approved, the loan release is recorded separately by the Treasurer — the same segregation of duties used for every other trust-bearing action.',
      },
      {
        q: 'Why do I need to be verified to request a loan?',
        a: 'Loans are an outflow, so KapitPondo requires identity verification first — it\'s the one control point that confirms who is actually borrowing before any group funds move.',
      },
    ],
  },
  {
    heading: 'Roles & governance',
    items: [
      {
        q: 'What does each group role do?',
        a: 'Organizer — approves members, loans, expenses, corrections and the year-end distribution. Treasurer — holds the cash, checks payments that come in, releases loans and records expenses. Member — joins, contributes, and requests or repays loans.',
      },
      {
        q: 'Why can\'t an officer approve their own loan or penalty?',
        a: 'That\'s KapitPondo\'s core control rule: nobody approves anything of their own. The Organizer decides everyone\'s loans, and the Treasurer decides the Organizer\'s own.',
      },
    ],
  },
  {
    heading: 'Verification & security',
    items: [
      {
        q: 'What does verifying my identity unlock?',
        a: 'Requesting a loan, creating your own group, and being appointed Treasurer. You can see your current status and what\'s still needed at the top of your Profile.',
      },
      {
        q: 'My ID or selfie photo won\'t display — what do I do?',
        a: 'Pull down to refresh My Submission first — this is usually a slow signed-image load, not a lost photo. If it still won\'t show after that, use Send Feedback below with the "Bug report" category and mention the screen.',
      },
      {
        q: 'Where can I review what KapitPondo collects about me?',
        a: 'Read the full Privacy Policy under Profile → Privacy & security. It covers exactly what\'s collected, why, and how long it\'s kept.',
      },
    ],
  },
];
