(function () {
  document.querySelectorAll('[data-project-tabs]').forEach(function (container) {
    var tabs = Array.from(container.querySelectorAll('[role="tab"]'));
    function select(tab, focus) {
      tabs.forEach(function (item) {
        var active = item === tab;
        item.setAttribute('aria-selected', String(active));
        item.tabIndex = active ? 0 : -1;
        document.getElementById(item.getAttribute('aria-controls')).hidden = !active;
      });
      if (focus) tab.focus();
      // Do not leave a link to a hidden card when switching categories.
      var panel = linkedProject();
      if (panel && panel.hidden) {
        history.replaceState(history.state, '', window.location.pathname + window.location.search);
      }
    }
    // A shared article can sit in a panel that starts out hidden.
    function linkedProject() {
      var project = document.getElementById(window.location.hash.slice(1));
      return project && container.contains(project) ? project.closest('[role="tabpanel"]') : null;
    }
    function revealProject() {
      var panel = linkedProject();
      if (!panel) return;
      var tab = tabs.find(function (item) { return item.getAttribute('aria-controls') === panel.id; });
      if (!tab) return;
      select(tab, false);
      document.getElementById(window.location.hash.slice(1)).scrollIntoView();
    }
    window.addEventListener('hashchange', revealProject);
    revealProject();

    tabs.forEach(function (tab, index) {
      tab.addEventListener('click', function () { select(tab, false); });
      tab.addEventListener('keydown', function (event) {
        var next;
        if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
        else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = tabs.length - 1;
        else return;
        event.preventDefault();
        select(tabs[next], true);
      });
    });
  });
}());
