"""Enable the scheduler once per Home Assistant instance."""

from homeassistant import config_entries
from homeassistant.data_entry_flow import FlowResult


class ClimateSchedulerConfigFlow(config_entries.ConfigFlow, domain="climate_scheduler"):
    async def async_step_user(self, user_input=None) -> FlowResult:
        await self.async_set_unique_id("climate_scheduler")
        self._abort_if_unique_id_configured()
        if user_input is not None:
            return self.async_create_entry(title="Climate Scheduler", data={})
        return self.async_show_form(step_id="user")
