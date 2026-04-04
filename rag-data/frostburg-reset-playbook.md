# Frostburg State University Password Reset Playbook

## University
- Name: Frostburg State University (FSU)
- Identity Provider: Microsoft security layer is part of the final verification flow
- Additional checkpoints: CAPTCHA check may appear before final Microsoft layer

## Primary Sources
- IT Help Desk: https://www.frostburg.edu/information-technology/Services/it-help-desk.php
- Password Management: https://www.frostburg.edu/information-technology/Services/password-management.php
- Password Complexity Requirements: https://www.frostburg.edu/information-technology/Services/password-complexity-requirements.php

## Entry Points and Navigation
1. Open FSU Password Management page.
2. Find and click the red "Change Your Password" button.
3. If starting from Password Complexity Requirements page, click the red "Change Your Password" button at the bottom.
4. Continue through CAPTCHA and Microsoft security layer if presented.

## Known Link Paths for Fallback
- https://www.frostburg.edu/information-technology/Services/password-management.php
- https://www.frostburg.edu/information-technology/Services/password-complexity-requirements.php
- https://www.frostburg.edu/information-technology/Services/it-help-desk.php

Fallback rule:
- If automation fails at any layer, return/send the best previously reached FSU URL from this list.
- If an actionable reset-session URL is available, prefer that URL.

## Delivery Rules
- Preferred delivery: email + SMS
- Acceptable fallback: email only if SMS fails

## Operational Requirements
- Log:
  - Username and email of the target password-change user
  - Date/time of each run
  - Number of attempts used
- Do NOT log or store passwords
- If flow fails, return/send link from previous successful layer

## Password Policy Notes (FSU published)
- Minimum length: 12 characters
- Must contain at least one character from 3 of 4 categories:
  - Uppercase letters
  - Lowercase letters
  - Numbers
  - Special characters
- Must not include common words, personal identifiers, username, or email
- Must not match the last 10 passwords

## Help Desk Contact
- Phone: 301-687-7777 (x7777), 24/7 listed
- Email: helpdesk@frostburg.edu

## Notes for MCP Automation
- Use `universityPortalUrl` set to Password Management URL for best first hop.
- Keep selectors resilient to content/button text changes.
- If CAPTCHA blocks progress, surface a manual-action-required result with last known good URL.
