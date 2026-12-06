export interface Guide { slug: string; title: string; description: string; intro: string; sections: Array<{heading:string; points:string[]}>; }
export const GUIDES: Guide[] = [
 { slug:'battery-stc-evidence-checklist', title:'Battery STC Evidence Checklist for Australian Installers',
   description:'A practical checklist for assembling battery STC evidence: photos, serials, documents and sign-off, with manual submission notes.',
   intro:'Use this checklist before you hand a battery job to your STC agent or submit in the REC Registry. SolarOps AU records and checks evidence; it does not auto-submit to CER and cannot guarantee acceptance. Always verify current CER rules for the installation date.',
   sections:[
    {heading:'Before install day',points:['Confirm the accepted quote, design, battery model and usable capacity recorded on the job match what will be installed.','Check designer and installer accreditation details and expiry dates are recorded.','Confirm DNSP approval or the recorded reason it is not required, and keep the portal reference on the job.']},
    {heading:'On site',points:['Capture installer setup, mid-install and commissioning photos in the required categories, keeping original files with timestamp and geolocation metadata.','Photograph completion, equipment serial labels and battery labelling clearly enough to read.','Enter panel, inverter and battery serials exactly as labelled and fix count or duplicate warnings before leaving site.']},
    {heading:'Documents and sign-off',points:['Record designer/installer and retailer statements, electrical safety certificate, assignment form or owner-rights confirmation, and WA Notice of Completion where it applies.','Complete commissioning and installer sign-off.','Fix every failed readiness check, download the STC Agent Pack ZIP or PDF, then send it to your agent or submit manually and record the real REC Registry reference. Keep documents available for CER request for 5 years.']}]},
 { slug:'cer-photo-labelling-guide', title:'CER Photo and Labelling Guide: What to Capture On Site',
   description:'Which install photos to capture for solar and battery evidence packs, and how to avoid unreadable labels and missing metadata.',
   intro:'Photo evidence fails jobs when categories are missing, labels are unreadable, or original metadata is stripped. This guide is a capture aid only — verify current CER photo requirements before relying on it.',
   sections:[
    {heading:'Capture the full set',points:['Installer setup, mid-install and commissioning photos showing the accredited installer on site.','Completion photo of the finished installation.','Serial-label photos for panels, inverter and battery that match the serials entered on the job.','Battery labelling photos at the meter box, inside the switchboard cover, and on the battery front and sides where required.']},
    {heading:'Keep photos usable',points:['Upload original files, not screenshots or messaging-app copies that strip timestamp and geolocation metadata.','Fill the frame with the label, avoid glare, and retake any photo where serials or label text cannot be read.','Check each photo lands in the correct category on the job before sign-off; AI QC in SolarOps is an assist only and a person must review and sign off.']}]},
 { slug:'dnsp-tracking-guide', title:'DNSP Tracking Guide: From Accepted Quote to Approval',
   description:'How to track DNSP applications, export limits, portal references and approval status for Australian solar and battery jobs.',
   intro:'DNSP submission happens in the network portal. SolarOps AU tracks the status, export limit and reference on the job so scheduling decisions are based on recorded approval, not memory.',
   sections:[
    {heading:'Before you apply',points:['Record the accepted quote, contract snapshot and deposit paid or waived.','Confirm the suggested DNSP for the site postcode and state, and verify exceptions yourself.','Check requested export against the network standard limit for the supply phase and record any variation.']},
    {heading:'Apply and track',points:['Submit manually in the DNSP portal and record the portal reference, requested and approved export, and notes on the job.','Move the status through Submitted, Waiting Info, then Approved or Rejected; record Not Required only with a reason.','Do not schedule installation until DNSP is Approved or recorded Not Required, and re-check approval conditions if the design changes.']}]},
];
export const guideBySlug=(slug:string)=>GUIDES.find(g=>g.slug===slug);
