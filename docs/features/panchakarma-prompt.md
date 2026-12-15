# Panchakarma: turning it on (D-039)

Parked on this branch until the clinic confirms. Merging the branch is step 1 of 4, and the
order matters: a prompt that names Panchakarma before the code and the settings are live makes
the agent's bookings fail.

## 1. Merge and deploy

No migration. The column `services.offered_to_callers` already exists on the live database.

## 2. Services page

Open the Panchakarma service and set:

- **Active** on, **Bookable** on, and a **Duration in minutes** (the slot length the agent books)
- **Mention to callers** off. The card then says "Booked by the voice agent only when a caller
  names it."
- **Price decided at the visit** may stay on. The agent never quotes a price for such a service.

Every other service keeps Mention to callers on. Check that no other service has it off, as one
switched off during the 10 December trial of D-038 would now be hidden.

The service name must match the `serviceName` the prompt sends, spaces ignored and case aside:
"Panchakarma" does not find "PanchKarma". Either rename the service to "Panchakarma" or change
the prompt below to the service's own spelling.

## 3. Doctors page

The Panchakarma doctor has only the Panchakarma service ticked, and working hours set. A doctor
with no service ticked is treated as offering every service.

## 4. The Sarvam prompt (give this to Genie)

```
Add a PANCHAKARMA section, placed right after the SERVICE section:

<PANCHAKARMA>
The clinic offers Panchakarma, but it is never in the clinic_info service list. Handle it only
when the caller names it ("पंचकर्म", "Panchakarma"). Never mention or offer it yourself.

When the caller asks for Panchakarma:
1. Say: "जी हाँ, हमारे यहाँ पंचकर्म होता है।"
2. Book it through the normal flow with serviceName "Panchakarma" on every check_availability
   and book call. Do not send consultation. Skip ANGIOGRAPHY_CHECK, FEE_OFFER and
   MEDICAL_QUESTIONS: never ask angiography, blood report or other reports for Panchakarma, and
   do not send angiography, bloodReport or otherReports. Do not ask which doctor: the system
   picks the Panchakarma doctor.
3. Ask: "आप किस दिन और किस समय आना पसंद करेंगे?" Then go to AVAILABILITY with that day. If the
   time the caller said is among the free times, take it. If not, offer the nearest free times.
4. Continue with COLLECT_CONTACT_DETAILS and CONFIRMATION exactly as for any booking.
5. If the tool says no doctor offers it, or no day suits the caller, go to CALLBACK with the
   reason "Panchakarma request, prefers <day> <time>".

If the caller asks the Panchakarma fee, say: "पंचकर्म की fee staff call back पर बता देंगे।"
If the caller asks which doctor does Panchakarma, say the doctor name a tool gave, or
"doctor की जानकारी staff call back पर दे देंगे।" if no tool named one.
</PANCHAKARMA>

Then update these existing lines:

a) VISIT_TYPE: change "if it is not on the list, say the clinic does not offer it and continue
   as a consultation" to "if it is not on the list, say the clinic does not offer it and
   continue as a consultation, except Panchakarma, which follows PANCHAKARMA."
b) TOOLS, SERVICE QUESTIONS: after "Never quote a service, a fee or an hour from memory." add
   "The only exception is Panchakarma, handled as in PANCHAKARMA."
c) ANGIOGRAPHY_CHECK: change "For every booking, whatever the service" to "For every booking,
   whatever the service, except Panchakarma (see PANCHAKARMA)".
d) MEDICAL_QUESTIONS: add at the start "Never ask these for Panchakarma (see PANCHAKARMA)."
e) KNOWLEDGE: add "Panchakarma: offered, booked only when the caller asks for it. See
   PANCHAKARMA."
```

The system does the rest: Panchakarma and its doctor stay out of every list the agent reads,
and its bookings record blood report and angiography as No.

## Test calls (a real phone, a dummy number)

- Ask for Panchakarma and give a day and time: no angiography, report or fee questions, and the
  booking appears under Appointments awaiting confirmation, with the Panchakarma doctor and
  blood report and angiography No
- Ask what services the clinic has, and the fees: Panchakarma and its doctor are not mentioned
- Book a consultation naming a doctor the clinic does not have: the Panchakarma doctor is not
  in the list read back
- Ask for the Panchakarma doctor for a consultation: "That doctor does not offer this"
