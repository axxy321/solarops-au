import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { operatorPublicConfig, type OperatorPublicConfig } from '../shared/readiness.ts';
import type { PublicAppConfig } from '../shared/types.ts';
import { Logo } from '../components/Logo.tsx';
import { SkipLink } from '../components/SkipLink.tsx';

/**
 * Operator-configured legal pages.
 *
 * SolarOps AU is operated from India for Australian solar and battery
 * installers. Optional public details may be supplied through the server
 * configuration; absent optional details are omitted from the page.
 */

const DEFAULT_OPERATOR = operatorPublicConfig({});

function useOperatorConfig(): OperatorPublicConfig {
  const [operator, setOperator] = useState<OperatorPublicConfig>(DEFAULT_OPERATOR);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/config/public')
      .then((res) => (res.ok ? res.json() : null))
      .then((config: PublicAppConfig | null) => {
        if (!cancelled && config?.operator) setOperator(config.operator);
      })
      .catch(() => {
        // Keep honest unconfigured defaults if config cannot be loaded.
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return operator;
}

function operatorLabel(operator: OperatorPublicConfig): string {
  const name = operator.legalName || 'SolarOps AU';
  return operator.abn ? `${name} (ABN ${operator.abn})` : name;
}

function OperatorNotice({ operator }: { operator: OperatorPublicConfig }) {
  return (
    <div
      role="note"
      className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-relaxed text-amber-900"
    >
      <strong>About the operator:</strong> SolarOps AU is operated by{' '}
      {operatorLabel(operator)}
      {!operator.abn && ', based in India'}, for Australian
      solar and battery installers. Support is provided from India and
      subscription pricing is in AUD.
      {!operator.abn && ' SolarOps AU is not an Australian company and'} does
      not claim NETCC approval; NETCC obligations remain with the relevant
      retailer or Approved Seller.
    </div>
  );
}

function LegalShell({
  title,
  intro,
  operator,
  children,
}: {
  title: string;
  intro: string;
  operator: OperatorPublicConfig;
  children: React.ReactNode;
}) {
  return (
    <>
      <SkipLink />
      <main id="main-content" className="min-h-screen bg-slate-50 px-4 py-10 text-slate-800 sm:px-6">
      <article className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10">
        <Logo markClassName="h-9 w-9" textClassName="text-base" />
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-[#0B1F3A]">
          {title}
        </h1>
        {operator.effectiveDate && (
          <p className="mt-3 text-sm text-slate-500">
            Effective date: {operator.effectiveDate}
          </p>
        )}
        <p className="mt-5 leading-relaxed">{intro}</p>
        <div className="mt-6">
          <OperatorNotice operator={operator} />
        </div>
        <div className="mt-8 space-y-8 leading-relaxed [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-[#0B1F3A] [&_li]:ml-5 [&_li]:list-disc [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:space-y-2">
          {children}
        </div>
        <nav
          aria-label="Legal pages"
          className="mt-10 flex flex-wrap gap-x-5 gap-y-2 border-t border-slate-200 pt-6 text-sm font-medium text-[#0B1F3A]"
        >
          <Link className="underline underline-offset-4" to="/">
            Home
          </Link>
          <Link className="underline underline-offset-4" to="/privacy">
            Privacy Policy
          </Link>
          <Link className="underline underline-offset-4" to="/terms">
            Terms of Service
          </Link>
          <Link className="underline underline-offset-4" to="/stc-trust">
            STC Worked Examples
          </Link>
        </nav>
      </article>
    </main>
    </>
  );
}

export function PrivacyPage() {
  const operator = useOperatorConfig();
  return (
    <LegalShell
      title="Privacy Policy"
      operator={operator}
      intro={`This policy explains how ${operatorLabel(operator)}, the operator of SolarOps AU, handles personal information in connection with the SolarOps AU service. SolarOps AU is built and operated from India for Australian solar and battery installers. It refers to the Privacy Act 1988 (Cth) and the Australian Privacy Principles where they apply.`}
    >
      <section>
        <h2>1. Who is responsible for what</h2>
        <p>
          SolarOps AU is used by solar and battery installation businesses
          (&ldquo;customer businesses&rdquo;). A customer business decides
          what information about its own customers, employees, contractors
          and jobs it enters into the service, and is responsible for having
          a lawful basis and any required consents for collecting and using
          that information. The operator handles that information to provide,
          secure and support the service, as described in this policy.
        </p>
        <p>
          If you are an end customer of an installation business and your
          question is about a job, quote or contract, contact that business
          first. You may also contact the operator using the details in
          section 11.
        </p>
      </section>

      <section>
        <h2>2. Information handled</h2>
        <p>Depending on how the service is used, this may include:</p>
        <ul>
          <li>
            Account and company details, such as names, email addresses,
            phone numbers, business details, roles and accreditation details
            entered by users.
          </li>
          <li>
            Job and customer records entered by a customer business, such as
            contact details, site addresses, survey and design information,
            quotes, contracts, invoices, serial numbers and service or
            complaint records.
          </li>
          <li>
            Photos and files uploaded to a job, which may include location
            metadata where a device or user provides it.
          </li>
          <li>
            Billing and subscription metadata. Card details are handled by
            the payment provider configured by the operator, not stored as
            full card numbers in SolarOps AU.
          </li>
          <li>
            Technical and security information, such as sign-in events, audit
            records, device and browser information, IP address, error logs
            and records needed to prevent misuse.
          </li>
          <li>
            Support communications sent to the operator.
          </li>
        </ul>
        <p>
          Please do not enter information the service does not need, such as
          passwords for other systems or unrelated sensitive information.
        </p>
      </section>

      <section>
        <h2>3. Why information is used</h2>
        <ul>
          <li>To create and administer accounts and workspaces.</li>
          <li>
            To provide job, compliance, document, invoicing and related
            workflow features requested by a customer business.
          </li>
          <li>To authenticate users and protect accounts and data.</li>
          <li>
            To process subscriptions, send service notices and provide
            support.
          </li>
          <li>
            To diagnose faults, maintain audit records and improve
            reliability and usability.
          </li>
          <li>
            To comply with legal obligations and respond to lawful requests.
          </li>
        </ul>
        <p>
          Personal information is not sold. It is not used for unrelated
          marketing without a lawful basis and, where required, consent.
        </p>
      </section>

      <section>
        <h2>4. Disclosure and service providers</h2>
        <p>
          SolarOps AU is built and operated from India. Authorised operator
          and support personnel in India may access personal information as
          needed to provide, secure and support the service. Information may
          also be disclosed to service providers the operator uses to run
          SolarOps AU — including hosting, database, file-storage, email,
          payment and, where a customer business connects it, accounting
          providers (for example Supabase, Vercel, GoDaddy Professional Email (Titan SMTP), Paddle and Xero) —
          only as needed for them to provide their services.
          {operator.serviceProviders &&
            ` Current provider and sub-processor details: ${operator.serviceProviders}`}
        </p>
        <p>
          This means personal information may be disclosed to, stored in, or
          accessed from India and other countries where those providers
          operate, outside Australia. The operator takes reasonable steps
          required by applicable Australian privacy law in relation to
          overseas disclosure.
        </p>
        <p>
          Information may also be disclosed where required or authorised by
          law, to protect safety or legal rights, or as part of a genuine
          sale or restructure of the business, subject to applicable law.
        </p>
      </section>

      <section>
        <h2>5. Security</h2>
        <p>
          The operator takes reasonable steps designed to protect personal
          information from misuse, interference, loss and unauthorised
          access, modification or disclosure. These steps may include access
          controls, tenant separation, authentication, transport encryption,
          logging and backups. No online service can guarantee absolute
          security.
        </p>
        <p>
          Customer businesses are responsible for managing their users,
          keeping credentials confidential, assigning appropriate roles and
          promptly removing access for people who no longer need it.
        </p>
      </section>

      <section>
        <h2>6. Retention</h2>
        <p>
          Information is kept while an account is active and afterwards only
          for as long as reasonably needed for the purposes in this policy,
          including legal, tax, accounting, dispute and compliance record
          obligations. Backup copies
          {operator.backupRetention
            ? ` are retained for ${operator.backupRetention} and then`
            : ' are'}{' '}
          deleted or overwritten in the ordinary backup cycle, subject to any
          legal hold.
        </p>
      </section>

      <section>
        <h2>7. Access, correction, export and deletion requests</h2>
        <p>
          You may request access to, or correction of, personal information
          held about you. A workspace administrator may also request an
          export of the customer business&rsquo;s data, or deletion of an
          account or workspace
          {operator.privacyEmail ? (
            <>
              {' '}by emailing {operator.privacyEmail}
            </>
          ) : (
            ' by contacting the operator'
          )}.
        </p>
        <ul>
          <li>
            <strong>Who should ask:</strong> for workspace data, the request
            should come from an authorised administrator of that workspace.
            For your own personal information, you may ask directly; if the
            information was entered by an installation business, the operator
            may need to refer the request to, or verify it with, that
            business.
          </li>
          <li>
            <strong>Verification:</strong> the operator may ask for
            information reasonably needed to verify identity and authority
            before exporting or deleting data. This protects against
            unauthorised disclosure or destruction.
          </li>
          <li>
            <strong>Export:</strong> where an export is provided, it will be
            in a commonly available electronic format for the records that can
            reasonably be exported, which may include structured data and
            uploaded files. Some system, security or third-party records may
            not be exportable in the same form.
          </li>
          <li>
            <strong>Deletion:</strong> verified deletion requests will be
            actioned for data the operator is not required or permitted to
            retain. Records needed for legal, tax, accounting, safety,
            dispute or compliance purposes may be retained for the required
            period, and backup copies are removed through the ordinary backup
            cycle described in section 6.
          </li>
          <li>
            <strong>Timing:</strong> the operator will acknowledge a request
            and aim to respond within a reasonable time, ordinarily within 30
            days after identity and authority are verified. If more time is
            needed, or a request cannot be met in full, the operator will
            explain why.
          </li>
        </ul>
        <p>
          <strong>Data exit:</strong> the company owner can download a tenant
          data export from Settings (&ldquo;Export My Data (Owner)&rdquo;) as
          structured JSON, and can request deletion from Settings or by
          contacting the operator. Integration tokens and invite/acceptance
          secrets are never included in an export. The JSON export is a
          structured-data export; keep your own copies of job PDFs, photos
          and other files you must retain, and ask the operator if you need
          help exporting records that are not in the JSON. A deletion request
          is not actioned immediately: identity, authority and any retention
          obligations are verified first, as described above.
        </p>
        <p>
          Export before cancelling is strongly recommended.
          {operator.exportWindow &&
            ` After cancellation, workspace data remains available for export for ${operator.exportWindow}, unless a longer period is required by law or agreed in writing.`}
        </p>
      </section>

      <section>
        <h2>8. Cookies and local storage</h2>
        <p>
          SolarOps AU may use cookies or browser local storage that are
          necessary for sign-in, security, preferences and offline field
          features.
          {operator.analytics
            ? ` Analytics and non-essential cookie details: ${operator.analytics}`
            : ' SolarOps AU does not use analytics or advertising cookies.'}
        </p>
      </section>

      <section>
        <h2>9. Children</h2>
        <p>
          SolarOps AU is a business service and is not directed to children.
          Do not create an account for a child or enter a child&rsquo;s
          personal information unless there is a lawful basis and any
          required consent.
        </p>
      </section>

      <section>
        <h2>10. Changes to this policy</h2>
        <p>
          This policy may be updated to reflect changes to the service, the
          operator&rsquo;s providers or the law. The updated version will be
          published in the service with a new effective date. Material changes
          will be notified by a reasonable method, such as email or an
          in-service notice.
        </p>
      </section>

      <section>
        <h2>11. Contact and complaints</h2>
        {(operator.privacyEmail || operator.postalAddress) && (
          <p>
            {operator.privacyEmail && <>Privacy contact: {operator.privacyEmail}</>}
            {operator.privacyEmail && operator.postalAddress && <br />}
            {operator.postalAddress && <>Postal address: {operator.postalAddress}</>}
          </p>
        )}
        <p>
          If you believe your privacy has been interfered with, contact the
          operator first so the concern can be investigated. If you are not
          satisfied with the response, you may complain to the Office of the
          Australian Information Commissioner (OAIC).
        </p>
      </section>
    </LegalShell>
  );
}

export function TermsPage() {
  const operator = useOperatorConfig();
  return (
    <LegalShell
      title="Terms of Service"
      operator={operator}
      intro={`These terms govern access to and use of SolarOps AU, provided by ${operatorLabel(operator)}. SolarOps AU is built and operated from India for Australian solar and battery installers, with support from India and subscription pricing in AUD. By creating an account, accessing or using the service, you agree to these terms for yourself and, where you act for a business, for that business.`}
    >
      <section>
        <h2>1. The service</h2>
        <p>
          SolarOps AU provides software tools for Australian solar and battery
          installation businesses to record and manage customers, jobs,
          surveys, designs, quotes, contracts, installation evidence,
          invoices, service work and complaints.
        </p>
        <p>
          SolarOps AU is built and operated from India for Australian solar
          and battery installers. It records and checks information entered
          into it. DNSP, STC and state-scheme features are tracking and record
          tools only: unless a feature expressly says otherwise, SolarOps AU
          does not submit applications to a distribution network service
          provider (DNSP), the Clean Energy Regulator, a state scheme
          administrator, an STC trader or any other Australian body for you;
          does not take payments from your customers; and does not replace
          your accounting, stock, dispatch or other business systems.
          Submissions remain with the relevant Australian bodies and portals,
          and you remain responsible for checking requirements and making
          those submissions manually. In particular, the installer or
          retailer is responsible for eligibility, the accuracy and
          completeness of evidence, submission deadlines, and any further
          information a DNSP, registry, scheme administrator or STC trader
          requests. An evidence pack, readiness check or STC calculation in
          SolarOps AU is a preparation and record tool only: it is not an
          approval, and it does not guarantee that STCs will be created,
          accepted or paid for, or that any application will succeed. SolarOps AU is not a NETCC Approved Seller and
          does not claim NETCC approval; any NETCC obligations remain with
          the relevant retailer or Approved Seller.
        </p>
      </section>

      <section>
        <h2>2. Accounts and workspaces</h2>
        <ul>
          <li>
            You must provide accurate account and business information and
            keep it up to date.
          </li>
          <li>
            You are responsible for activity under your account and for
            keeping credentials confidential.
          </li>
          <li>
            Workspace administrators are responsible for inviting users,
            assigning roles and removing access when it is no longer needed.
          </li>
          <li>
            Notify the operator promptly
            {operator.supportEmail ? ` at ${operator.supportEmail}` : ''} if you
            suspect unauthorised access.
          </li>
        </ul>
      </section>

      <section>
        <h2>3. Your data and responsibilities</h2>
        <p>
          As between you and the operator, you retain ownership of the data
          you enter into SolarOps AU (&ldquo;customer data&rdquo;). You grant
          the operator a licence to host, copy, process and display customer
          data only as needed to provide, secure and support the service and
          comply with law.
        </p>
        <p>You are responsible for:</p>
        <ul>
          <li>
            the accuracy, completeness and legality of customer data,
            including customer consents and privacy notices;
          </li>
          <li>
            checking quotes, calculations (including STC counts, zone
            ratings, deeming years and battery factors against current
            Clean Energy Regulator requirements), contracts, compliance
            records and invoices before relying on or issuing them;
          </li>
          <li>
            holding the licences, accreditations and insurance required for
            your work; and
          </li>
          <li>
            keeping your own copies of records you must retain, including
            exports taken before cancellation.
          </li>
        </ul>
      </section>

      <section>
        <h2>4. Acceptable use</h2>
        <p>You must not:</p>
        <ul>
          <li>use the service unlawfully or to infringe another person&rsquo;s rights;</li>
          <li>
            attempt to access another workspace, account or system without
            authorisation;
          </li>
          <li>
            interfere with the service, introduce malicious code, or bypass
            security, usage or billing controls;
          </li>
          <li>
            upload content you do not have the right to use, or use the
            service to send spam or misleading communications; or
          </li>
          <li>
            copy, resell or provide the service to third parties except as
            expressly permitted in writing.
          </li>
        </ul>
      </section>

      <section>
        <h2>5. Plans, fees and cancellation</h2>
        <p>
          Plan features, prices, billing periods, trial terms and any usage
          limits are those shown when you subscribe.
          {operator.planTerms && ` Plan and billing terms: ${operator.planTerms}`}{' '}
          Subscription prices are in Australian dollars (AUD) and, unless
          stated otherwise, exclusive of GST. If GST applies, it will be
          added and shown as required by law.
        </p>
        <p>
          Subscriptions renew and may be cancelled as described at checkout
          and in your billing settings. Cancellation stops future renewal; it
          does not by itself delete workspace data. Data exit: before
          cancelling, the company owner can download the tenant data export
          (structured JSON) from Settings and should keep copies of job
          PDFs, photos and other files the business must retain. After
          cancellation, an authorised administrator may request an export or
          deletion as described in the Privacy Policy, subject to identity
          and authority verification and any legal retention obligations.
          {operator.exportWindow &&
            ` After cancellation, data remains available for export for ${operator.exportWindow}, unless a longer period is required by law or agreed in writing.`}{' '}
          Data export and deletion requests are handled as described in the
          Privacy Policy.
        </p>
        <p>
          Fees already paid are non-refundable except where required by law,
          including the Australian Consumer Law, or where the operator agrees
          otherwise in writing.
        </p>
      </section>

      <section>
        <h2>6. Availability, changes and support</h2>
        <p>
          The operator aims to keep the service available and secure but does
          not guarantee uninterrupted or error-free operation. Maintenance,
          provider outages and events outside the operator&rsquo;s reasonable
          control may affect availability.
        </p>
        <p>
          Features may be added, changed or removed. Where a change would
          materially reduce core functionality for a paid plan, the operator
          will give reasonable notice where practicable.
        </p>
        <p>
          Support is provided from India. The operator&rsquo;s target is a
          first response by the end of the next Australian business day
          (Monday to Friday, excluding Australian public holidays) for
          support requests sent to the operator&rsquo;s published support
          contact. That is a response target only — not a guarantee,
          service-level agreement or service credit — and resolution may
          take longer where a request is complex or depends on a third-party
          provider. Do not rely on support response times for DNSP, STC or
          other regulatory deadlines, which remain your responsibility.
        </p>
        {operator.supportEmail && <p>Support contact: {operator.supportEmail}</p>}
      </section>

      <section>
        <h2>7. Third-party services</h2>
        <p>
          The service may link to or integrate with third-party services.
          Those services are provided by their own operators under their own
          terms, and the operator is not responsible for them except to the
          extent required by law.
          {operator.serviceProviders &&
            ` Current material third-party services: ${operator.serviceProviders}`}
        </p>
      </section>

      <section>
        <h2>8. Intellectual property</h2>
        <p>
          The operator and its licensors own the service, software, design and
          documentation, excluding customer data. These terms do not transfer
          ownership of the service to you. Feedback may be used to improve the
          service without obligation to you.
        </p>
      </section>

      <section>
        <h2>9. Suspension and termination</h2>
        <p>
          The operator may suspend or terminate access where reasonably
          necessary for security, non-payment, material breach of these terms,
          unlawful use or a legal requirement. Where practicable and lawful,
          notice and an opportunity to remedy will be given first.
        </p>
        <p>
          On termination, your right to use the service ends. Sections that by
          their nature should survive — including data, fees owing,
          intellectual property, liability and governing law — continue to
          apply.
        </p>
      </section>

      <section>
        <h2>10. Consumer rights and liability</h2>
        <p>
          Nothing in these terms excludes, restricts or modifies any right,
          guarantee or remedy that cannot lawfully be excluded, including
          under the Australian Consumer Law.
        </p>
        <p>
          To the maximum extent permitted by law, the service is provided
          without warranties beyond those that cannot be excluded, and the
          operator is not liable for indirect or consequential loss, loss of
          profit, or loss arising from inaccurate data entered by users,
          from reference data or calculations you did not verify against
          current requirements, or from submissions you make (or fail to
          make) to third-party portals, except to the extent the operator
          caused or contributed to the loss.
        </p>
        {operator.liabilityCap && (
          <p>
            Subject to the paragraph above and to law, the operator&rsquo;s
            total liability arising from the service is limited to{' '}
            {operator.liabilityCap}. Any limitation is reduced to the extent
            the operator caused or contributed to the loss.
          </p>
        )}
      </section>

      <section>
        <h2>11. Indemnity</h2>
        <p>
          You indemnify the operator against claims and reasonable costs
          arising from your unlawful use of the service, your customer data,
          or your breach of these terms, except to the extent caused by the
          operator.
        </p>
      </section>

      <section>
        <h2>12. Changes to these terms</h2>
        <p>
          These terms may be updated. The updated version will be published in
          the service with a new effective date. Material changes will be
          notified by a reasonable method, such as email or an in-service
          notice, before they take effect where practicable. Continuing to use
          the service after the effective date means you accept the updated
          terms, subject to any right to cancel under section 5.
        </p>
      </section>

      <section>
        <h2>13. General</h2>
        {(operator.governingLaw || operator.supportEmail || operator.postalAddress) && (
          <p>
            {operator.governingLaw &&
              `These terms are governed by the law of ${operator.governingLaw}, Australia. `}
            {(operator.supportEmail || operator.postalAddress) && (
              <>
                Notices to the operator may be sent to{' '}
                {[operator.supportEmail, operator.postalAddress]
                  .filter(Boolean)
                  .join(' or ')}
                .
              </>
            )}
          </p>
        )}
        <p>
          If part of these terms is unenforceable, the rest continues in
          effect. A failure to enforce a provision is not a waiver. You may
          not assign these terms without the operator&rsquo;s consent, except
          as part of a genuine sale of your business where the assignee agrees
          to these terms.
        </p>
      </section>
    </LegalShell>
  );
}
