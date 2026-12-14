# Project brief: Pulse dashboard

Prepared by Maya, 1 February 2027. All names and numbers here are made up for a test.

## Goal

Fernbrook Labs wants an internal dashboard called Pulse that shows, every week, how many
customer feedback messages arrived, split by product area. It must be live for the whole
support team by 5 March 2027. Work starts on 1 February 2027.

## Team

- Maya, project lead
- Dev, backend engineer
- Sunil, data analyst
- Tara, finance approver (she signs off any new recurring cost)
- Lena, QA

## What exists today

Feedback arrives through a vendor tool called Echo. Today Sunil copies a CSV out of Echo
by hand every Monday and pastes it into a spreadsheet. That takes about two hours and
people stop trusting the numbers by Wednesday. Nobody wants to keep doing it.

## What we need built

A small pipeline that pulls the Echo data into a table once a week, a dashboard page that
reads from that table, and a short guide for the support team. Dev builds the pipeline,
Sunil defines the product-area split and builds the dashboard page, Lena tests both.

## Vendor notes

Echo has two ways to get data out: the CSV export we use now and a newer export API. The
API is faster and returns the full history in one call, and the vendor says it is stable
for production use. We would use the API. Please note that the vendor's export API is
switched off for maintenance from 10 February 2027 to 16 February 2027, both days
included, so nothing that pulls data from it can run in that window. The vendor's support
desk is open on weekdays only and answers within one working day.

## Money

The hosting for the table costs a small monthly fee. Tara has to approve it before the
dashboard goes live, and she has said she needs two working days to review.

## Out of scope

Alerts, email digests and any change to how feedback is collected.
