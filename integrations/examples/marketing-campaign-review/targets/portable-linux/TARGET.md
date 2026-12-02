# Paired Linux runner

Use the [portable runner setup](https://github.com/safetechio/inheriti-integrations/blob/main/apps/inheriti-cli/docs/automation-setup.md#custom-runner-and-ansible) to pair the runner and configure its local workload identity.

Activate the draft plan grant with the chosen SafeKey Agent as responsible. For the separate send plan, create and activate a grant with the human responsible member and configure the required human release before testing. Use the same runner connection only if its trust settings match both jobs and the operator authorizes access to both plans. Review the [responsible member guidance](https://github.com/safetechio/inheriti-integrations/blob/main/apps/inheriti-cli/skill/inheriti-cli/references/automations.md#choose-the-responsible-member) before changing a grant.

Run the documented commands explicitly on the paired Linux workload. The reviewed send is a one-shot command with no scheduler. Verify the approval or denial in Business and the outcome in Mailchimp separately.
